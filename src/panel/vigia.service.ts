import { Injectable, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { Correo, urlApp } from '../auth/correo';
import { horaArg } from './admins';
import { RegistroUso } from './registro';

const CADA = 5 * 60 * 1000;
/** No repite el mismo aviso antes de esto. */
const SILENCIO = 3 * 3600 * 1000;
/** Con al menos tantos errores y esta proporción en la última hora, avisa. */
export const MIN_ERRORES = 5;
export const PROPORCION = 0.2;

/**
 * Mira la salud de la API desde adentro cada 5 minutos y avisa por mail (Resend, a
 * PANEL_AVISOS_PARA o admin@monasafer.com) si la base se desconectó o si muchos pedidos
 * están fallando. Que la API entera se caiga lo avisa el chequeo de afuera
 * (.github/workflows/vigia.yml), porque desde acá no se puede. VIGIA=0 lo apaga.
 */
@Injectable()
export class VigiaService implements OnApplicationBootstrap, OnModuleDestroy {
  private reloj?: NodeJS.Timeout;
  private ultimo = new Map<string, number>();
  private sinBase = 0;
  private avisoBase = false;

  constructor(
    @InjectConnection() private readonly conexion: Connection,
    private readonly registro: RegistroUso,
    private readonly correo: Correo,
  ) {}

  onApplicationBootstrap() {
    if (process.env.NODE_ENV === 'test' || process.env.VIGIA === '0') return;
    this.reloj = setInterval(() => void this.revisar().catch((e) => console.error('[vigia]', e)), CADA);
    this.reloj.unref();
  }

  onModuleDestroy() {
    clearInterval(this.reloj);
  }

  para() {
    return process.env.PANEL_AVISOS_PARA ?? process.env.COMENTARIOS_PARA ?? 'admin@monasafer.com';
  }

  /** Devuelve qué avisos mandó (para los tests). */
  async revisar(ahora = new Date()): Promise<string[]> {
    const mandados: string[] = [];
    if (this.conexion.readyState !== 1) {
      // Dos vueltas seguidas sin base (10 min) para no avisar por un corte de segundos.
      if (++this.sinBase >= 2 && (await this.avisar('base', ahora, 'La API no llega a la base de datos',
        'Hace más de 10 minutos que la API de Monasafer no está conectada a MongoDB. La gente no puede ver ni cargar nada.')))
      {
        this.avisoBase = true;
        mandados.push('base');
      }
      return mandados;
    }
    this.sinBase = 0;
    if (this.avisoBase) {
      this.avisoBase = false;
      this.ultimo.delete('base');
      await this.correo.enviar(this.para(), '✅ Monasafer: la base volvió', this.html('La API volvió a conectarse a la base de datos.'));
      mandados.push('base-volvio');
    }
    await this.registro.volcar();
    const horas = [horaArg(new Date(ahora.getTime() - 3600 * 1000)), horaArg(ahora)];
    const docs = await this.conexion
      .db!.collection('salud_api')
      .find({ _id: { $in: horas as never[] } })
      .toArray();
    const pedidos = docs.reduce((s, d) => s + (d.pedidos ?? 0), 0);
    const errores = docs.reduce((s, d) => s + (d.errores ?? 0), 0);
    if (errores >= MIN_ERRORES && errores / Math.max(1, pedidos) >= PROPORCION) {
      const ok = await this.avisar('errores', ahora, `Monasafer: ${errores} errores en la última hora`,
        `En la última hora fallaron ${errores} de ${pedidos} pedidos a la API (errores 500). En el panel están los últimos con su ruta y mensaje.`);
      if (ok) mandados.push('errores');
    }
    return mandados;
  }

  private async avisar(tipo: string, ahora: Date, asunto: string, texto: string) {
    const antes = this.ultimo.get(tipo);
    if (antes && ahora.getTime() - antes < SILENCIO) return false;
    this.ultimo.set(tipo, ahora.getTime());
    const ok = await this.correo.enviar(this.para(), `🚨 ${asunto}`, this.html(texto));
    if (!ok) this.ultimo.delete(tipo);
    return ok;
  }

  private html(texto: string) {
    return `<div style="font-family:system-ui,sans-serif;max-width:480px;margin:auto;color:#2b2118">
<p style="font-size:40px;margin:0">🐒</p><p>${texto}</p>
<p><a href="${urlApp()}/#panel">Abrir el panel</a></p></div>`;
  }
}
