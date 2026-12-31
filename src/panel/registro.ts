import {
  CallHandler,
  ExecutionContext,
  HttpException,
  Injectable,
  NestInterceptor,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { Types } from 'mongoose';
import { Observable, catchError, tap, throwError } from 'rxjs';
import { diaArg, horaArg } from './admins';

/** Más que esto es un pedido lento. */
export const LENTO_MS = 1500;
const VOLCAR_CADA = 60 * 1000;
/** Lo de salud y errores se borra solo a los 90 días (índice TTL). */
const VIVE_S = 90 * 24 * 3600;

/** De qué parte de la app es un pedido, por el primer tramo de la ruta. */
export function areaDe(ruta: string): string {
  const tramo = ruta.split('?')[0].split('/').filter(Boolean);
  if (tramo[0] === 'gastos' && tramo.includes('pagar')) return 'pagar';
  if (tramo[0] === 'gastos' && tramo.includes('usos')) return 'usos';
  if (tramo[0] === 'usos') return 'usos';
  return tramo[0] ?? 'raiz';
}

interface Hora {
  pedidos: number;
  errores: number;
  clientes: number;
  msTotal: number;
  lentos: number;
  maxMs: number;
}

/**
 * Anota el uso de la API para el panel (Fede, 31/12/2026): qué días entra cada persona y a
 * qué partes, y por hora cuántos pedidos, errores y demoras hubo. Junta en memoria y vuelca
 * a la base una vez por minuto, para no sumar una escritura a cada pedido.
 *
 * - `actividad` `{usuarioId, dia, pedidos, areas: {gastos: n, ...}}`
 * - `salud_api` `{_id: 'AAAA-MM-DDTHH', pedidos, errores (5xx), clientes (4xx), msTotal, lentos, maxMs}`
 * - `errores_api` los 5xx con ruta y mensaje; `arranques_api` cada vez que la API levanta.
 */
@Injectable()
export class RegistroUso implements OnApplicationBootstrap, OnApplicationShutdown {
  private actividad = new Map<string, { pedidos: number; areas: Record<string, number> }>();
  private horas = new Map<string, Hora>();
  private errores: { fecha: Date; metodo: string; ruta: string; estado: number; mensaje: string }[] = [];
  private reloj?: NodeJS.Timeout;
  readonly arranque = new Date();

  constructor(@InjectConnection() private readonly conexion: Connection) {}

  async onApplicationBootstrap() {
    if (process.env.NODE_ENV !== 'test') {
      this.reloj = setInterval(() => void this.volcar(), VOLCAR_CADA);
      this.reloj.unref();
    }
    try {
      const db = this.conexion.db!;
      await Promise.all([
        db.collection('salud_api').createIndex({ fecha: 1 }, { expireAfterSeconds: VIVE_S }),
        db.collection('errores_api').createIndex({ fecha: 1 }, { expireAfterSeconds: VIVE_S }),
        db.collection('arranques_api').createIndex({ fecha: 1 }, { expireAfterSeconds: VIVE_S }),
        db.collection('actividad').createIndex({ usuarioId: 1, dia: 1 }, { unique: true }),
        db.collection('actividad').createIndex({ dia: 1 }),
      ]);
      await db.collection('arranques_api').insertOne({ fecha: this.arranque });
    } catch (e) {
      console.error('[registro] no se pudo preparar', e);
    }
  }

  async onApplicationShutdown() {
    clearInterval(this.reloj);
    await this.volcar();
  }

  anotar(p: {
    usuarioId?: string;
    metodo: string;
    ruta: string;
    estado: number;
    ms: number;
    mensaje?: string;
    fecha?: Date;
  }) {
    const fecha = p.fecha ?? new Date();
    if (p.usuarioId && Types.ObjectId.isValid(p.usuarioId)) {
      const clave = `${p.usuarioId}|${diaArg(fecha)}`;
      const a = this.actividad.get(clave) ?? { pedidos: 0, areas: {} };
      a.pedidos++;
      const area = areaDe(p.ruta);
      a.areas[area] = (a.areas[area] ?? 0) + 1;
      this.actividad.set(clave, a);
    }
    const hora = horaArg(fecha);
    const h = this.horas.get(hora) ?? { pedidos: 0, errores: 0, clientes: 0, msTotal: 0, lentos: 0, maxMs: 0 };
    h.pedidos++;
    if (p.estado >= 500) h.errores++;
    else if (p.estado >= 400) h.clientes++;
    h.msTotal += p.ms;
    if (p.ms > LENTO_MS) h.lentos++;
    h.maxMs = Math.max(h.maxMs, p.ms);
    this.horas.set(hora, h);
    if (p.estado >= 500 && this.errores.length < 200)
      this.errores.push({
        fecha,
        metodo: p.metodo,
        ruta: p.ruta.split('?')[0].slice(0, 200),
        estado: p.estado,
        mensaje: (p.mensaje ?? '').slice(0, 500),
      });
  }

  /** Pasa lo juntado a la base. Si falla, lo devuelve a memoria para la próxima vuelta. */
  async volcar() {
    if (this.conexion.readyState !== 1) return;
    const actividad = this.actividad;
    const horas = this.horas;
    const errores = this.errores;
    this.actividad = new Map();
    this.horas = new Map();
    this.errores = [];
    const db = this.conexion.db!;
    try {
      if (actividad.size)
        await db.collection('actividad').bulkWrite(
          [...actividad].map(([clave, a]) => {
            const [usuarioId, dia] = clave.split('|');
            const inc: Record<string, number> = { pedidos: a.pedidos };
            for (const [area, n] of Object.entries(a.areas)) inc[`areas.${area}`] = n;
            return {
              updateOne: {
                filter: { usuarioId: new Types.ObjectId(usuarioId), dia },
                update: { $inc: inc, $setOnInsert: { creado: new Date() } },
                upsert: true,
              },
            };
          }),
          { ordered: false },
        );
      if (horas.size)
        await db.collection('salud_api').bulkWrite(
          [...horas].map(([hora, h]) => ({
            updateOne: {
              filter: { _id: hora as never },
              update: {
                $inc: { pedidos: h.pedidos, errores: h.errores, clientes: h.clientes, msTotal: h.msTotal, lentos: h.lentos },
                $max: { maxMs: h.maxMs },
                $set: { fecha: new Date() },
              },
              upsert: true,
            },
          })),
          { ordered: false },
        );
      if (errores.length) await db.collection('errores_api').insertMany(errores);
    } catch (e) {
      console.error('[registro] no se pudo volcar', e);
      // Lo que no entró se pierde: son métricas, no plata. Mejor eso que duplicar.
    }
  }
}

/** Rutas que no cuentan: los chequeos de vida y el propio panel. */
const NO_CUENTAN = new Set(['ping', 'salud', 'panel', 'admin']);

/** Mide cada pedido (después del guard, así sabe quién es) y se lo pasa a RegistroUso. */
@Injectable()
export class RegistroInterceptor implements NestInterceptor {
  constructor(private readonly registro: RegistroUso) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (ctx.getType() !== 'http') return next.handle();
    const req = ctx.switchToHttp().getRequest<{ method: string; url: string; usuarioId?: string }>();
    const res = ctx.switchToHttp().getResponse<{ statusCode: number }>();
    if (NO_CUENTAN.has(areaDe(req.url))) return next.handle();
    const inicio = Date.now();
    const base = { usuarioId: req.usuarioId, metodo: req.method, ruta: req.url };
    return next.handle().pipe(
      tap(() => this.registro.anotar({ ...base, estado: res.statusCode, ms: Date.now() - inicio })),
      catchError((e: unknown) => {
        const estado = e instanceof HttpException ? e.getStatus() : 500;
        this.registro.anotar({
          ...base,
          estado,
          ms: Date.now() - inicio,
          mensaje: e instanceof Error ? e.message : String(e),
        });
        return throwError(() => e);
      }),
    );
  }
}
