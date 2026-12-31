import { Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import type { Document } from 'mongodb';
import { ZONA, diaArg, horaArg } from './admins';
import { RegistroUso } from './registro';

const DIA_MS = 24 * 3600 * 1000;

/**
 * Lugares donde una persona deja rastro con su fecha. Sirven para saber qué días usó la app
 * antes de que existiera `actividad` (31/12/2026) y para no depender solo de ella.
 */
const RASTROS: [string, string][] = [
  ['gastos', 'createdAt'],
  ['gastos', 'updatedAt'],
  ['meses_gasto', 'updatedAt'],
  ['usos_reserva', 'createdAt'],
  ['ingresos_extra', 'createdAt'],
  ['cuentas', 'updatedAt'],
  ['movimientos_cajon', 'createdAt'],
  ['bolsillos', 'updatedAt'],
  ['uso_ia', 'createdAt'],
  ['comentarios', 'createdAt'],
];

/** Lo que cuesta Mona: la carga de Fede del 30/12/2026 a la noche (hora argentina) (IA_CREDITO_USD y IA_CREDITO_DESDE la cambian). */
const credito = () => ({
  usd: Number(process.env.IA_CREDITO_USD ?? 20),
  desde: process.env.IA_CREDITO_DESDE ?? '2026-12-30',
});

/** Arma los números del panel de uso (Fede, 31/12/2026). Solo lectura. */
@Injectable()
export class PanelService {
  constructor(
    @InjectConnection() private readonly conexion: Connection,
    private readonly registro: RegistroUso,
  ) {}

  hoy(): Date {
    return new Date();
  }

  private col(nombre: string) {
    return this.conexion.db!.collection(nombre);
  }

  private agregar<T extends Document = Document>(nombre: string, pipeline: Document[]) {
    return this.col(nombre).aggregate<T>(pipeline).toArray();
  }

  /** usuarioId → días (AAAA-MM-DD, hora argentina) en que usó la app. */
  async diasActivos(): Promise<Map<string, Set<string>>> {
    const dias = new Map<string, Set<string>>();
    const sumar = (u: unknown, d: string) => {
      const k = String(u);
      if (!dias.has(k)) dias.set(k, new Set());
      dias.get(k)!.add(d);
    };
    const porRastro = RASTROS.map(([c, campo]) =>
      this.agregar<{ _id: { u: unknown; d: string } }>(c, [
        { $match: { [campo]: { $type: 'date' } } },
        {
          $group: {
            _id: {
              u: '$usuarioId',
              d: { $dateToString: { format: '%Y-%m-%d', date: `$${campo}`, timezone: ZONA } },
            },
          },
        },
      ]),
    );
    const [actividad, altas, ...rastros] = await Promise.all([
      this.col('actividad').find({}, { projection: { usuarioId: 1, dia: 1 } }).toArray(),
      this.col('usuarios').find({}, { projection: { _id: 1, createdAt: 1 } }).toArray(),
      ...porRastro,
    ]);
    const existen = new Set(altas.map((u) => String(u._id)));
    for (const u of altas) if (u.createdAt) sumar(u._id, diaArg(u.createdAt));
    for (const a of actividad) sumar(a.usuarioId, a.dia);
    for (const r of rastros) for (const x of r) sumar(x._id.u, x._id.d);
    // Rastros de cuentas ya borradas no cuentan.
    for (const k of [...dias.keys()]) if (!existen.has(k)) dias.delete(k);
    return dias;
  }

  async panel() {
    await this.registro.volcar();
    const ahora = this.hoy();
    const hoy = diaArg(ahora);
    const hace = (n: number) => diaArg(new Date(ahora.getTime() - n * DIA_MS));
    const desde = (n: number) => new Date(ahora.getTime() - n * DIA_MS);
    const ultimos30 = Array.from({ length: 30 }, (_, i) => hace(29 - i));

    const [dias, usuarios, suscritos, usuarios_, uso, mona, salud] = await Promise.all([
      this.diasActivos(),
      this.col('usuarios')
        .find({}, { projection: { email: 1, nombre: 1, createdAt: 1, googleSub: 1, premiumHasta: 1 } })
        .toArray(),
      this.col('suscripciones').distinct('usuarioId', { estado: 'authorized' }),
      this.agregar<{ _id: unknown; n: number }>('gastos', [
        { $match: { archivado: false } },
        { $group: { _id: '$usuarioId', n: { $sum: 1 } } },
      ]),
      this.uso(desde, hace),
      this.mona(desde, ultimos30),
      this.salud(ahora, hace),
    ]);

    const pagos = new Set(suscritos.map(String));
    const gastosDe = new Map(usuarios_.map((g) => [String(g._id), g.n]));
    const activosDesde = (d: string) =>
      [...dias.values()].filter((s) => [...s].some((x) => x >= d)).length;
    const altaDia = (u: Document) => (u.createdAt ? diaArg(u.createdAt) : '');

    // Volvieron después de la primera semana: de los que se registraron hace más de 7 días,
    // cuántos usaron la app algún día a partir del séptimo.
    let base = 0;
    let volvieron = 0;
    for (const u of usuarios) {
      if (!u.createdAt || ahora.getTime() - u.createdAt.getTime() < 7 * DIA_MS) continue;
      base++;
      const corte = diaArg(new Date(u.createdAt.getTime() + 7 * DIA_MS));
      if ([...(dias.get(String(u._id)) ?? [])].some((d) => d >= corte)) volvieron++;
    }

    const premiumDe = (u: Document) =>
      pagos.has(String(u._id))
        ? 'pago'
        : u.premiumHasta && u.premiumHasta.getTime() > ahora.getTime()
          ? 'prueba'
          : null;

    const lista = usuarios
      .map((u) => {
        const d = [...(dias.get(String(u._id)) ?? [])].sort();
        return {
          nombre: u.nombre ?? '',
          email: u.email,
          alta: altaDia(u),
          ultimoDia: d[d.length - 1] ?? null,
          diasActivos: d.length,
          gastos: gastosDe.get(String(u._id)) ?? 0,
          google: !!u.googleSub,
          premium: premiumDe(u),
        };
      })
      .sort((a, b) => (b.ultimoDia ?? '').localeCompare(a.ultimoDia ?? '') || b.alta.localeCompare(a.alta));

    return {
      generado: ahora,
      hoy,
      usuarios: {
        total: usuarios.length,
        conGoogle: usuarios.filter((u) => u.googleSub).length,
        premiumPago: usuarios.filter((u) => premiumDe(u) === 'pago').length,
        premiumPrueba: usuarios.filter((u) => premiumDe(u) === 'prueba').length,
        nuevos: {
          hoy: usuarios.filter((u) => altaDia(u) === hoy).length,
          semana: usuarios.filter((u) => altaDia(u) >= hace(6)).length,
          mes: usuarios.filter((u) => altaDia(u) >= hace(29)).length,
        },
        activos: { hoy: activosDesde(hoy), semana: activosDesde(hace(6)), mes: activosDesde(hace(29)) },
        retencion: { base, volvieron },
        porDia: ultimos30.map((d) => ({
          dia: d,
          nuevos: usuarios.filter((u) => altaDia(u) === d).length,
          activos: [...dias.values()].filter((s) => s.has(d)).length,
        })),
        lista,
      },
      uso,
      mona,
      salud,
    };
  }

  private async uso(desde: (n: number) => Date, hace: (n: number) => string) {
    const d30 = desde(30);
    const [porTipo, tarjetas, creados, pagos, usos, ingresos, cuentas, bolsillos, cajon, comentarios, areas] =
      await Promise.all([
        this.agregar<{ _id: string; n: number }>('gastos', [
          { $match: { archivado: false } },
          { $group: { _id: '$tipo', n: { $sum: 1 } } },
        ]),
        this.col('gastos').countDocuments({ archivado: false, tarjeta: { $type: 'string' } }),
        this.col('gastos').countDocuments({ createdAt: { $gte: d30 } }),
        this.col('meses_gasto').countDocuments({ pagado: true, pagadoEn: { $gte: d30 } }),
        this.col('usos_reserva').countDocuments({ createdAt: { $gte: d30 }, porDias: { $ne: true } }),
        this.col('ingresos_extra').countDocuments({ createdAt: { $gte: d30 } }),
        this.col('cuentas').countDocuments({ archivada: { $ne: true } }),
        this.col('bolsillos').countDocuments({}),
        this.col('movimientos_cajon').countDocuments({ createdAt: { $gte: d30 } }),
        this.col('comentarios').countDocuments({ estado: 'nuevo' }),
        this.agregar<{ _id: string; pedidos: number; personas: number }>('actividad', [
          { $match: { dia: { $gte: hace(6) } } },
          { $project: { usuarioId: 1, a: { $objectToArray: { $ifNull: ['$areas', {}] } } } },
          { $unwind: '$a' },
          { $group: { _id: '$a.k', pedidos: { $sum: '$a.v' }, u: { $addToSet: '$usuarioId' } } },
          { $project: { pedidos: 1, personas: { $size: '$u' } } },
          { $sort: { personas: -1, pedidos: -1 } },
        ]),
      ]);
    return {
      gastosPorTipo: Object.fromEntries(porTipo.map((t) => [t._id, t.n])),
      tarjetas,
      ultimos30: { gastosNuevos: creados, pagos, usosReserva: usos, ingresosExtra: ingresos, movimientosCajon: cajon },
      cuentas,
      bolsillos,
      comentariosNuevos: comentarios,
      areasSemana: areas.map((a) => ({ area: a._id, personas: a.personas, pedidos: a.pedidos })),
    };
  }

  private async mona(desde: (n: number) => Date, ultimos30: string[]) {
    const c = credito();
    const inicioCredito = new Date(`${c.desde}T00:00:00-03:00`);
    const [porDia, total, desdeCarga] = await Promise.all([
      this.agregar<{ _id: string; mensajes: number; costo: number; u: unknown[] }>('uso_ia', [
        { $match: { createdAt: { $gte: desde(31) } } },
        {
          $group: {
            _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: ZONA } },
            mensajes: { $sum: 1 },
            costo: { $sum: '$costoUsd' },
            u: { $addToSet: '$usuarioId' },
          },
        },
      ]),
      this.agregar<{ mensajes: number; costo: number }>('uso_ia', [
        { $group: { _id: null, mensajes: { $sum: 1 }, costo: { $sum: '$costoUsd' } } },
      ]),
      this.agregar<{ mensajes: number; costo: number; u: unknown[] }>('uso_ia', [
        { $match: { createdAt: { $gte: inicioCredito } } },
        { $group: { _id: null, mensajes: { $sum: 1 }, costo: { $sum: '$costoUsd' }, u: { $addToSet: '$usuarioId' } } },
      ]),
    ]);
    const dia = new Map(porDia.map((d) => [d._id, d]));
    const t = total[0] ?? { mensajes: 0, costo: 0 };
    const dc = desdeCarga[0] ?? { mensajes: 0, costo: 0, u: [] };
    return {
      porDia: ultimos30.map((d) => ({
        dia: d,
        mensajes: dia.get(d)?.mensajes ?? 0,
        costoUsd: dia.get(d)?.costo ?? 0,
        personas: dia.get(d)?.u.length ?? 0,
      })),
      total: { mensajes: t.mensajes, costoUsd: t.costo },
      credito: {
        cargadoUsd: c.usd,
        desde: c.desde,
        mensajes: dc.mensajes,
        personas: dc.u.length,
        gastadoUsd: dc.costo,
        quedaUsd: Math.max(0, c.usd - dc.costo),
      },
      topeDiarioUsd: Number(process.env.IA_PRESUPUESTO_DIARIO_USD ?? 1),
    };
  }

  private async salud(ahora: Date, hace: (n: number) => string) {
    const desde24 = horaArg(new Date(ahora.getTime() - 23 * 3600 * 1000));
    const [horas, semana, errores, arranques] = await Promise.all([
      this.col('salud_api').find({ _id: { $gte: desde24 as never } }).sort({ _id: 1 }).toArray(),
      this.agregar<{ pedidos: number; errores: number; clientes: number; msTotal: number; lentos: number; maxMs: number }>(
        'salud_api',
        [
          { $match: { _id: { $gte: hace(6) } } },
          {
            $group: {
              _id: null,
              pedidos: { $sum: '$pedidos' },
              errores: { $sum: '$errores' },
              clientes: { $sum: '$clientes' },
              msTotal: { $sum: '$msTotal' },
              lentos: { $sum: '$lentos' },
              maxMs: { $max: '$maxMs' },
            },
          },
        ],
      ),
      this.col('errores_api')
        .find({}, { projection: { _id: 0 } })
        .sort({ fecha: -1 })
        .limit(15)
        .toArray(),
      this.col('arranques_api')
        .find({ fecha: { $gte: new Date(ahora.getTime() - 7 * DIA_MS) } }, { projection: { _id: 0, fecha: 1 } })
        .sort({ fecha: -1 })
        .toArray(),
    ]);
    const s = semana[0] ?? { pedidos: 0, errores: 0, clientes: 0, msTotal: 0, lentos: 0, maxMs: 0 };
    const mem = process.memoryUsage();
    return {
      base: this.conexion.readyState === 1,
      proceso: {
        arranque: this.registro.arranque,
        minutosArriba: Math.round(process.uptime() / 60),
        memoriaMb: Math.round(mem.rss / 1024 / 1024),
        node: process.version,
      },
      horas: horas.map((h) => ({
        hora: String(h._id),
        pedidos: h.pedidos,
        errores: h.errores,
        clientes: h.clientes ?? 0,
        msPromedio: h.pedidos ? Math.round(h.msTotal / h.pedidos) : 0,
        lentos: h.lentos,
        maxMs: h.maxMs,
      })),
      semana: {
        pedidos: s.pedidos,
        errores: s.errores,
        clientes: s.clientes,
        msPromedio: s.pedidos ? Math.round(s.msTotal / s.pedidos) : 0,
        lentos: s.lentos,
        maxMs: s.maxMs,
      },
      errores,
      arranques: arranques.map((a) => a.fecha),
    };
  }
}
