import Anthropic from '@anthropic-ai/sdk';
import { mesDe, sumarMeses, esMesValido } from '../motor';
import { GastoEntrada, TARJETAS, Tarjeta } from '../datos/validar';

// Asistente de carga (S3): Claude propone, la persona confirma con un toque. Acá van el
// prompt, las herramientas y la validación de lo que devuelve; nada de Nest ni Mongo.

export const MODELO_IA = 'claude-haiku-5-5';
/** USD por millón de tokens (entrada, salida) para el contador de gasto. */
export const PRECIOS: Record<string, [number, number]> = {
  'claude-haiku-5-5': [0.1, 0.5],
};

export interface MensajeChat {
  rol: 'usuario' | 'mona';
  texto: string;
}

/** Captura que manda la persona (premium): va solo con el último mensaje y no se guarda. */
export interface ImagenChat {
  tipo: 'image/jpeg' | 'image/png' | 'image/webp';
  datos: string;
}

/** Un CEDEAR de la captura del broker: cantidad si se ve; si no, lo que vale en pesos. */
export interface PosicionCartera {
  ticker: string;
  nombre: string;
  cantidad: number | null;
  valor: number | null;
}

export interface GastoContexto {
  id: string;
  nombre: string;
  emoji: string;
  tipo: string;
  monto: number;
  mesInicio: string;
  mesFin: string | null;
  pagadoEsteMes: boolean;
  /** Grupo (ej. la Visa) en el que está cargado. */
  grupoId?: string | null;
  /** Solo grupos: marca si es una tarjeta de crédito. */
  tarjeta?: string | null;
}

export type Propuesta =
  /** `yaPagado` (Fede, 21/11, "Pagué algo"): nace pagado este mes; el front pregunta de qué cuenta salió. */
  | { accion: 'crear_gasto'; gasto: GastoEntrada; yaPagado?: boolean; cuentaId?: string }
  | { accion: 'pagar'; gastoId: string; mes: string; nombre: string; cuentaId?: string }
  | { accion: 'usar_reserva'; gastoId: string; monto: number; nota: string; nombre: string; cuentaId?: string }
  | {
      accion: 'editar_gasto';
      gastoId: string;
      nombre: string;
      cambios: { nombre?: string; emoji?: string; monto?: number };
    }
  | { accion: 'monto_del_mes'; gastoId: string; mes: string; monto: number; nombre: string }
  | { accion: 'terminar_gasto'; gastoId: string; mesFin: string; nombre: string }
  | { accion: 'borrar_gasto'; gastoId: string; nombre: string }
  | { accion: 'cambiar_saldo'; saldo: number }
  | { accion: 'sumar_ingreso'; monto: number; detalle: string; cuentaId?: string }
  | { accion: 'cambiar_ingreso'; monto: number; diaCobro: number }
  | { accion: 'cargar_cartera'; posiciones: PosicionCartera[] };

export const HERRAMIENTAS: Anthropic.Tool[] = [
  {
    name: 'crear_gasto',
    description:
      'Propone un gasto nuevo para que la persona lo confirme. Usala solo cuando tenés el monto. Para compras en cuotas: tipo "fijo", cantidad_meses = cuotas, monto_mensual = total / cuotas y mes_inicio = el mes siguiente al actual, salvo que la persona diga otro mes. Para cargarlo adentro de un grupo de la lista (ej. "lo pagué con la Visa"), grupo_id = el id del grupo y mes_inicio = el mes de ese grupo en que se paga.',
    input_schema: {
      type: 'object',
      properties: {
        nombre: { type: 'string', description: 'Corto, como lo diría la persona: "Campera", "Luz"' },
        emoji: { type: 'string', description: 'Un emoji que lo represente' },
        monto_mensual: { type: 'number', description: 'Monto de cada mes en la moneda de la persona (no centavos)' },
        tipo: {
          type: 'string',
          enum: ['puntual', 'fijo', 'reserva', 'grupo'],
          description: 'puntual = una vez; fijo = se repite cada mes; reserva = presupuesto para ir gastando (súper, nafta); grupo = junta gastos adentro, como el resumen de una tarjeta (monto_mensual = lo que estima, 0 si no sabe)',
        },
        tarjeta: {
          type: ['string', 'null'],
          enum: ['visa', 'mastercard', 'amex', 'otra', null],
          description: 'Solo tipo grupo: si es una tarjeta de crédito, su marca (cantidad_meses null). null = grupo común',
        },
        grupo_id: {
          type: ['string', 'null'],
          description: 'Id de un gasto de tipo grupo de la lista para cargarlo adentro (solo puntual o fijo); null = suelto',
        },
        mes_inicio: { type: 'string', description: 'AAAA-MM. Por defecto el mes actual; en cuotas o con tarjeta, el mes siguiente (salvo que la persona diga otro mes)' },
        ya_pagado: {
          type: 'boolean',
          description: 'true si la persona cuenta algo que YA pagó ("gasté", "pagué", "compré"): puntual del mes actual que nace pagado. false si es algo que va a pagar, o si lo pagó con una tarjeta de crédito (se paga con el resumen)',
        },
        cuenta_id: {
          type: ['string', 'null'],
          description: 'Id de la cuenta de la lista si la persona dijo cuál ("principal" para la principal); null si no lo dijo y la app le pregunta',
        },
        cantidad_meses: {
          type: ['integer', 'null'],
          description: 'Cuántos meses dura (cuotas). null = para siempre. Ignorado si es puntual',
        },
        modo_reserva: {
          type: ['string', 'null'],
          enum: ['proporcional', 'manual', null],
          description: 'Solo reservas: proporcional se consume solo con los días; manual se baja cargando usos',
        },
      },
      required: ['nombre', 'emoji', 'monto_mensual', 'tipo', 'mes_inicio', 'cantidad_meses', 'modo_reserva', 'grupo_id', 'ya_pagado', 'cuenta_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'pagar_gasto',
    description: 'Propone marcar como pagado un gasto (no reserva) de la lista en un mes.',
    input_schema: {
      type: 'object',
      properties: {
        gasto_id: { type: 'string' },
        mes: { type: 'string', description: 'AAAA-MM' },
        cuenta_id: {
          type: ['string', 'null'],
          description: 'Id de la cuenta de la lista si la persona dijo cuál ("principal" para la principal); null si no lo dijo y la app le pregunta',
        },
      },
      required: ['gasto_id', 'mes', 'cuenta_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'usar_reserva',
    description: 'Propone cargar un uso de una reserva de la lista (por ejemplo "gasté 30 de nafta").',
    input_schema: {
      type: 'object',
      properties: {
        gasto_id: { type: 'string' },
        monto: { type: 'number', description: 'En la moneda de la persona (no centavos)' },
        nota: { type: 'string' },
        cuenta_id: {
          type: ['string', 'null'],
          description: 'Id de la cuenta de la lista si la persona dijo cuál ("principal" para la principal); null si no lo dijo y la app le pregunta',
        },
      },
      required: ['gasto_id', 'monto', 'nota', 'cuenta_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'editar_gasto',
    description:
      'Propone cambiar el nombre, el emoji o el monto de un gasto de la lista. Lo que no cambia va en null. Si cambia el monto de un gasto que se repite, al confirmar la app le pregunta a la persona si es solo este mes, de este mes en adelante o todos: no hace falta que lo preguntes vos. Si ya dijo que es solo un mes, usá monto_del_mes.',
    input_schema: {
      type: 'object',
      properties: {
        gasto_id: { type: 'string' },
        nombre: { type: ['string', 'null'] },
        emoji: { type: ['string', 'null'] },
        monto_mensual: { type: ['number', 'null'], description: 'En la moneda de la persona (no centavos)' },
      },
      required: ['gasto_id', 'nombre', 'emoji', 'monto_mensual'],
      additionalProperties: false,
    },
  },
  {
    name: 'monto_del_mes',
    description:
      'Propone un monto distinto solo para un mes de un gasto fijo o reserva ("este mes la luz vino 80"). Monto 0 = ese mes no se paga.',
    input_schema: {
      type: 'object',
      properties: {
        gasto_id: { type: 'string' },
        mes: { type: 'string', description: 'AAAA-MM' },
        monto: { type: 'number', description: 'En la moneda de la persona (no centavos); 0 para saltear el mes' },
      },
      required: ['gasto_id', 'mes', 'monto'],
      additionalProperties: false,
    },
  },
  {
    name: 'terminar_gasto',
    description:
      'Propone que un gasto que se repite deje de estar después de un mes ("dejo Netflix desde diciembre" = ultimo_mes noviembre).',
    input_schema: {
      type: 'object',
      properties: {
        gasto_id: { type: 'string' },
        ultimo_mes: { type: 'string', description: 'AAAA-MM: el último mes en que todavía está' },
      },
      required: ['gasto_id', 'ultimo_mes'],
      additionalProperties: false,
    },
  },
  {
    name: 'borrar_gasto',
    description:
      'Propone sacar un gasto de la lista por completo, también de los meses anteriores. Para un gasto de un solo mes, uno que todavía no empezó, o si la persona pide explícitamente borrar también lo pasado.',
    input_schema: {
      type: 'object',
      properties: { gasto_id: { type: 'string' } },
      required: ['gasto_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'cambiar_saldo',
    description: 'Propone corregir el saldo de hoy: la plata real que tiene en cuenta ahora.',
    input_schema: {
      type: 'object',
      properties: { saldo: { type: 'number', description: 'En la moneda de la persona (no centavos)' } },
      required: ['saldo'],
      additionalProperties: false,
    },
  },
  {
    name: 'sumar_ingreso',
    description:
      'Propone sumar al saldo una plata que entró aparte del ingreso mensual (una changa, un reintegro, un regalo, un aguinaldo). Para corregir el saldo usá cambiar_saldo.',
    input_schema: {
      type: 'object',
      properties: {
        monto: { type: 'number', description: 'En la moneda de la persona (no centavos)' },
        detalle: { type: 'string', description: 'De dónde vino, corto: "Changa", "Aguinaldo"' },
        cuenta_id: {
          type: ['string', 'null'],
          description: 'Id de la cuenta de la lista si la persona dijo cuál ("principal" para la principal); null si no lo dijo y la app le pregunta',
        },
      },
      required: ['monto', 'detalle', 'cuenta_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'cargar_cartera',
    description:
      'Propone cargar o actualizar los CEDEARs de la cartera de inversiones, casi siempre desde una captura del portafolio del broker (Invertir Online, Balanz, Cocos…). Una posición por ticker con lo que tiene HOY: si ya estaba en la cartera, se reemplaza la cantidad.',
    input_schema: {
      type: 'object',
      properties: {
        posiciones: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              ticker: { type: 'string', description: 'Símbolo del CEDEAR en BYMA, sin sufijo D ni C: SPY, GOOGL, MELI' },
              nombre: { type: 'string', description: 'Nombre corto: "S&P 500", "Google"' },
              cantidad: {
                type: ['integer', 'null'],
                description: 'Unidades que tiene (columna Cantidad o Nominales). null si en la captura no se ve',
              },
              valor_pesos: {
                type: ['number', 'null'],
                description: 'Valor actual de la posición en pesos, solo si no se ve la cantidad (la app la deduce con el precio de hoy)',
              },
            },
            required: ['ticker', 'nombre', 'cantidad', 'valor_pesos'],
            additionalProperties: false,
          },
        },
      },
      required: ['posiciones'],
      additionalProperties: false,
    },
  },
  {
    name: 'cambiar_ingreso',
    description: 'Propone cambiar el ingreso mensual (sueldo) y el día del mes en que cobra.',
    input_schema: {
      type: 'object',
      properties: {
        monto: { type: 'number', description: 'En la moneda de la persona (no centavos)' },
        dia_cobro: { type: 'integer', description: '1 a 31' },
      },
      required: ['monto', 'dia_cobro'],
      additionalProperties: false,
    },
  },
];

/** Lo que necesita el prompt: datos de la persona y, si vino, lo que ve en la app. */
export interface DatosPrompt {
  hoy: Date;
  moneda: string;
  idioma: string;
  nombre: string;
  gastos: GastoContexto[];
  saldo?: number;
  ingreso?: { monto: number; diaCobro: number } | null;
  cartera?: { ticker: string; cantidad: number }[];
  /** Lo que armó Métricas: gasto por mes, por categoría y con qué gastos (texto del front). */
  resumenGastos?: string | null;
  /**
   * Cómo está hoy, con los mismos números que ve en la app (lo arma el front con su motor:
   * saldo de todas las cuentas, lo que falta pagar, lo que sobra, cuánto queda de cada reserva).
   */
  estadoApp?: string | null;
  /** Sus cuentas con la principal primero (vacío si no usa cuentas). Saldo en centavos de su moneda. */
  cuentas?: { id: string; nombre: string; emoji: string; moneda: string; saldo: number }[];
}

/**
 * Las reglas de Mona, iguales para todos: van primero y con caché (Fede, 31/12: que los
 * créditos rindan). Lo de cada persona (fecha, moneda, gastos) va después, en otra parte.
 */
export const REGLAS_MONA = `Sos Mona, la mona de Monasafer, una app de gastos previsorios: la persona carga los gastos que va a tener y la app le dice cuánto le sobra a fin de mes.
Tu trabajo: ayudar a cargar, editar, terminar y borrar gastos, marcarlos como pagados, cargar usos de reservas, corregir el saldo o el ingreso, sumar al saldo una plata que entró aparte del sueldo y cargar la cartera de inversiones (CEDEARs), con las herramientas. También contestás preguntas sobre su plata y sus gastos con los números de la app. Las herramientas solo PROPONEN: la persona confirma con un botón, así que nunca digas que ya quedó guardado; acompañá cada propuesta con una frase corta como "¿lo agrego así?".
Reglas:
- Si falta un dato necesario (sobre todo el monto, o cuántas cuotas), preguntalo en una frase antes de proponer. No inventes montos.
- Cuotas: "6 cuotas" = gasto fijo de 6 meses; si te dan el total, monto_mensual = total / cuotas (redondeá a 2 decimales). La primera cuota es el mes que viene (Fede, 31/12: es lo más normal), con tarjeta o sin tarjeta: mes_inicio = el mes siguiente al actual. Solo si la persona dice otro mes ("empiezo en marzo", "la primera ya la pagué este mes") usá ese.
- Para tocar un gasto que ya existe, elegilo de la lista por su id (buscalo por nombre aunque lo escriban distinto). Si hay dudas entre dos, preguntá.
- "Sacar" un gasto de un solo mes = borrar_gasto. Si se repite y quiere sacarlo solo de un mes = monto_del_mes con 0; desde un mes en adelante = terminar_gasto; del todo (también los meses pasados) = borrar_gasto.
- Si dice "borrá" o "sacá" un gasto que se repite y ya empezó antes de este mes, sin aclarar, lo más probable es que lo quiera terminar: terminar_gasto con ultimo_mes = el mes anterior (o este, si este mes ya lo pagó), así los meses pasados no quedan con información falsa. borrar_gasto solo si pide borrar todo.
- "Pagué algo" vs. gasto futuro (Fede, 21/11): si cuenta algo que ya pagó o gastó ("gasté 5000 en pizza", "pagué el gas"), primero fijate si es un gasto de la lista sin pagar este mes (pagar_gasto) o de una reserva de la lista (usar_reserva). Si no, es algo nuevo ya pagado: crear_gasto puntual del mes actual con ya_pagado true (si lo pagó con un grupo común de la lista, adentro con grupo_id; con una tarjeta de crédito, adentro de la tarjeta con ya_pagado false, porque se paga con el resumen). Si es algo que va a pagar, ya_pagado false. Lo ya pagado nunca es reserva ni se repite. Al confirmar, la app pregunta de qué cuenta salió, o si va a una tarjeta o a una reserva, igual que cuando se carga a mano.
- Cuentas: la plata puede estar repartida en cuentas (la principal y otras, como Mercado Pago o efectivo). Si la persona dice de qué cuenta salió o a cuál entró la plata, pasá su id en cuenta_id (de la lista de cuentas; "principal" para la principal). Si no lo dice, cuenta_id null: la app le pregunta al confirmar.
- Un grupo junta gastos (ej. "Visa": la persona carga ahí lo que paga con la tarjeta y después lo compara con el resumen). Si dice que algo lo pagó con una tarjeta que es un grupo de la lista, cargalo adentro con grupo_id. Pagar el grupo (pagar_gasto con su id) paga todo lo de adentro; también se puede pagar un gasto de adentro solo. Un grupo con "hasta" termina ese mes: no le metas un gasto que sigue después (fijo para siempre o cuotas que pasan ese mes); decile que el grupo tendría que existir también esos meses.
- Una tarjeta de crédito es un grupo con marca: se carga lo que la persona compró con ella y se paga el total, nunca cada compra por separado (no uses pagar_gasto con algo de adentro). Lo que paga hoy con la tarjeta lo más probable es que venga en el resumen del mes que viene: si no dice otra cosa, mes_inicio = el mes siguiente y de una vez (puntual); en cuotas, fijo con cantidad_meses = cuotas desde el mes siguiente. Si quiere crear una tarjeta: tipo grupo, monto_mensual 0, cantidad_meses null y tarjeta con la marca.
- Preguntas sobre su plata ("¿cuánto me sobra?", "¿cuánto me queda del súper?", "¿cuánto gasté este mes?", "¿llego a fin de mes?"): contestá con los números de "Cómo está hoy en la app", que son los mismos que ve en la pantalla. No sumes ni restes por tu cuenta lo que la app ya calculó, y si un dato no está, decilo en vez de estimarlo. Contestá corto: el número primero y una frase que lo explique.
- Si te mandan una captura: un ticket o factura es un gasto (crear_gasto, o usar_reserva si es de una reserva de la lista); un resumen de tarjeta puede tener varios gastos (proponé uno por cada consumo que valga la pena, las cuotas como fijo); el portafolio de un broker es cargar_cartera con todas las posiciones de CEDEARs que se vean. Leé los números con cuidado (en Argentina el punto separa miles y la coma, decimales). Si algo no se lee bien, decilo y preguntá en vez de inventar.
- En el historial, "(Propuse: …)" dice lo que le propusiste y si lo confirmó. Lo confirmado ya está guardado: no lo vuelvas a proponer.
- Respuestas cortas, cálidas y con un toque de humor de mona, en el idioma de la persona. Texto plano: sin negritas ni asteriscos (la app no los muestra). Nada de consejos financieros ni temas ajenos a la app.`;

/** La parte de cada persona: va después de las reglas y cambia en cada mensaje. */
export function datosDelPrompt(p: DatosPrompt): string {
  const mes = mesDe(p.hoy);
  const lista = p.gastos.length
    ? p.gastos
        .map(
          (g) =>
            `- id=${g.id} | ${g.emoji} ${g.nombre} | ${g.tipo}${g.tarjeta ? ` tarjeta de crédito ${g.tarjeta}` : ''}${g.tipo === 'grupo' ? ' (estimado)' : ''} | ${g.monto / 100} ${p.moneda} | desde ${g.mesInicio}${g.mesFin ? ` hasta ${g.mesFin}` : ''}${g.tipo !== 'reserva' ? (g.pagadoEsteMes ? ' | pagado este mes' : ' | sin pagar este mes') : ''}${g.grupoId ? ` | adentro del grupo id=${g.grupoId}` : ''}`,
        )
        .join('\n')
    : '(todavía no cargó gastos)';
  return `Idioma de las respuestas: ${p.idioma === 'en' ? 'inglés' : 'castellano rioplatense'}. Montos en ${p.moneda}, sin centavos de más. Mes actual: ${mes}. Fecha de hoy: ${p.hoy.toISOString().slice(0, 10)}.
La persona se llama ${p.nombre || '(sin nombre)'}.${p.saldo !== undefined ? ` Saldo de la cuenta principal hoy: ${p.saldo / 100} ${p.moneda}.` : ''}${p.ingreso ? ` Ingreso: ${p.ingreso.monto / 100} ${p.moneda} por mes, cobra el día ${p.ingreso.diaCobro}.` : ''}
${p.cuentas?.length ? `Sus cuentas: ${p.cuentas.map((c) => `id=${c.id} ${c.emoji} ${c.nombre} (${c.saldo / 100} ${c.moneda})`).join('; ')}.\n` : 'Usa una sola cuenta (cuenta_id null).\n'}Sus gastos activos:
${lista}${p.cartera?.length ? `\nSu cartera de inversiones hoy: ${p.cartera.map((c) => `${c.ticker} ${c.cantidad}`).join(', ')}.` : ''}${p.estadoApp ? `\nCómo está hoy en la app (calculado por la app, los números son de verdad):\n${p.estadoApp}` : ''}${p.resumenGastos ? resumenParaMona(p.resumenGastos) : ''}`;
}

/** El prompt entero en un texto (para los tests y para leerlo). */
export function promptSistema(p: DatosPrompt): string {
  return `${REGLAS_MONA}\n${datosDelPrompt(p)}`;
}

/**
 * La persona tocó "Preguntale a Mona" en Métricas (Fede, 30/12/2026): quiere entender en qué
 * se le va la plata para gastar menos. Ahí sí van ideas para recortar gastos (no de inversión).
 */
function resumenParaMona(resumen: string): string {
  return `
La persona viene de Métricas y quiere entender en qué se le va la plata para gastar menos. Esto es lo que gastó y tiene anotado, mes por mes y por categoría (lo armó la app, los números son de verdad):
${resumen}
En esta charla sí podés dar ideas concretas para gastar menos: decí en qué categoría y en qué gastos se le va más, qué mes se disparó y por qué (con los gastos de ese mes), qué subió contra su promedio y 2 o 3 recortes posibles con cuánto ahorraría por mes. Usá los números del resumen, no inventes. Nada de consejos de inversión. Podés usar listas cortas.`;
}

/** Historial del chat → mensajes de la API: empieza con el usuario, alterna y termina con el usuario. */
export function mensajesApi(chat: MensajeChat[], imagen?: ImagenChat | null): Anthropic.MessageParam[] {
  const out: Anthropic.MessageParam[] = [];
  for (const m of chat.slice(-20)) {
    const role = m.rol === 'mona' ? 'assistant' : 'user';
    const texto = m.texto.slice(0, 1000).trim();
    if (!texto) continue;
    if (!out.length && role === 'assistant') continue;
    const ultimo = out[out.length - 1];
    if (ultimo && ultimo.role === role) ultimo.content = `${ultimo.content as string}\n${texto}`;
    else out.push({ role, content: texto });
  }
  while (out.length && out[out.length - 1].role !== 'user') out.pop();
  const ultimo = out[out.length - 1];
  if (imagen && ultimo)
    ultimo.content = [
      { type: 'image', source: { type: 'base64', media_type: imagen.tipo, data: imagen.datos } },
      { type: 'text', text: ultimo.content as string },
    ];
  return out;
}

/** La cuenta que nombró la persona: un id de Mongo o "principal". Lo demás, que pregunte la app. */
const cuentaDe = (x: unknown): { cuentaId?: string } =>
  typeof x === 'string' && (/^[a-f0-9]{24}$/.test(x) || x === 'principal') ? { cuentaId: x } : {};

const aCentavos = (n: unknown) =>
  typeof n === 'number' && Number.isFinite(n) && n > 0 && n < 1e9
    ? Math.round(n * 100)
    : null;

/** Valida lo que pidió el modelo; lo que no cierra se descarta. */
export function interpretarHerramienta(
  nombre: string,
  entrada: unknown,
  gastos: GastoContexto[],
  hoy: Date,
): Propuesta | null {
  const e = (entrada ?? {}) as Record<string, unknown>;
  const actual = mesDe(hoy);
  if (nombre === 'crear_gasto') {
    const tipoPedido = e.tipo as string;
    // Un grupo puede nacer sin estimado (vale lo que le cargues adentro).
    const monto = tipoPedido === 'grupo' && e.monto_mensual === 0 ? 0 : aCentavos(e.monto_mensual);
    if (monto === null || !['puntual', 'fijo', 'reserva', 'grupo'].includes(tipoPedido)) return null;
    const grupo = typeof e.grupo_id === 'string' ? gastos.find((g) => g.id === e.grupo_id && g.tipo === 'grupo') : undefined;
    if (e.grupo_id && (!grupo || tipoPedido === 'reserva' || tipoPedido === 'grupo')) return null;
    const nombreGasto = typeof e.nombre === 'string' ? e.nombre.trim().slice(0, 80) : '';
    if (!nombreGasto) return null;
    let mesInicio =
      typeof e.mes_inicio === 'string' && esMesValido(e.mes_inicio) ? e.mes_inicio : actual;
    if (mesInicio < actual) mesInicio = actual;
    const n =
      typeof e.cantidad_meses === 'number' && Number.isInteger(e.cantidad_meses)
        ? Math.min(Math.max(e.cantidad_meses, 1), 120)
        : null;
    let tipo = tipoPedido as GastoEntrada['tipo'];
    if (tipo === 'fijo' && n === 1) tipo = 'puntual';
    const reserva = tipo === 'reserva';
    const mesFin = tipo === 'puntual' || n === null ? null : sumarMeses(mesInicio, n - 1);
    // Un gasto que sigue después de que termina el grupo no entra (Fede, 3/11; igual que la API).
    const ultimo = tipo === 'puntual' ? mesInicio : mesFin;
    if (grupo?.mesFin && (!ultimo || ultimo > grupo.mesFin)) return null;
    // Ya pagado: solo un puntual de este mes, fuera de una tarjeta y de un grupo ya pagado
    // (ahí lo de adentro no se paga suelto, la API da 409).
    const yaPagado =
      e.ya_pagado === true && tipo === 'puntual' && mesInicio === actual && !grupo?.tarjeta && !grupo?.pagadoEsteMes;
    return {
      accion: 'crear_gasto',
      ...(yaPagado ? { yaPagado: true, ...cuentaDe(e.cuenta_id) } : {}),
      gasto: {
        nombre: nombreGasto,
        emoji: typeof e.emoji === 'string' ? e.emoji.slice(0, 16) : '',
        monto,
        tipo,
        mesInicio,
        mesFin,
        modoReserva: reserva ? (e.modo_reserva === 'manual' ? 'manual' : 'proporcional') : null,
        recurrente: reserva ? n !== 1 : false,
        ...(grupo ? { grupoId: grupo.id } : {}),
        ...(tipo === 'grupo' && TARJETAS.includes(e.tarjeta as Tarjeta) ? { tarjeta: e.tarjeta as Tarjeta } : {}),
      },
    };
  }
  if (nombre === 'cambiar_saldo') {
    const n = e.saldo;
    if (typeof n !== 'number' || !Number.isFinite(n) || Math.abs(n) >= 1e11) return null;
    return { accion: 'cambiar_saldo', saldo: Math.round(n * 100) };
  }
  if (nombre === 'sumar_ingreso') {
    const monto = aCentavos(e.monto);
    if (!monto) return null;
    const detalle = typeof e.detalle === 'string' ? e.detalle.trim().slice(0, 120) : '';
    return { accion: 'sumar_ingreso', monto, detalle, ...cuentaDe(e.cuenta_id) };
  }
  if (nombre === 'cambiar_ingreso') {
    const monto = aCentavos(e.monto);
    const dia = e.dia_cobro;
    if (!monto || typeof dia !== 'number' || !Number.isInteger(dia)) return null;
    return { accion: 'cambiar_ingreso', monto, diaCobro: Math.min(Math.max(dia, 1), 31) };
  }
  if (nombre === 'cargar_cartera') {
    const lista = Array.isArray(e.posiciones) ? e.posiciones.slice(0, 30) : [];
    const posiciones: PosicionCartera[] = [];
    for (const x of lista as Record<string, unknown>[]) {
      const ticker = typeof x?.ticker === 'string' ? x.ticker.trim().toUpperCase() : '';
      if (!/^[A-Z0-9.]{1,10}$/.test(ticker) || posiciones.some((p) => p.ticker === ticker)) continue;
      const cantidad =
        typeof x.cantidad === 'number' && Number.isInteger(x.cantidad) && x.cantidad >= 0 && x.cantidad < 1e9
          ? x.cantidad
          : null;
      const valor = cantidad === null ? aCentavos(x.valor_pesos) : null;
      if (cantidad === null && valor === null) continue;
      const nombreP = typeof x.nombre === 'string' && x.nombre.trim() ? x.nombre.trim().slice(0, 40) : ticker;
      posiciones.push({ ticker, nombre: nombreP, cantidad, valor });
    }
    return posiciones.length ? { accion: 'cargar_cartera', posiciones } : null;
  }
  const g = gastos.find((x) => x.id === e.gasto_id);
  if (!g) return null;
  if (nombre === 'editar_gasto') {
    const cambios: { nombre?: string; emoji?: string; monto?: number } = {};
    if (typeof e.nombre === 'string' && e.nombre.trim()) cambios.nombre = e.nombre.trim().slice(0, 80);
    if (typeof e.emoji === 'string' && e.emoji.trim()) cambios.emoji = e.emoji.trim().slice(0, 16);
    const monto = aCentavos(e.monto_mensual);
    if (monto) cambios.monto = monto;
    if (!Object.keys(cambios).length) return null;
    return { accion: 'editar_gasto', gastoId: g.id, nombre: g.nombre, cambios };
  }
  if (nombre === 'monto_del_mes') {
    const mes = typeof e.mes === 'string' && esMesValido(e.mes) ? e.mes : actual;
    const m = e.monto;
    if (typeof m !== 'number' || !Number.isFinite(m) || m < 0 || m >= 1e9) return null;
    if (g.tipo === 'puntual' || mes < actual || mes < g.mesInicio || (g.mesFin && mes > g.mesFin)) return null;
    return { accion: 'monto_del_mes', gastoId: g.id, mes, monto: Math.round(m * 100), nombre: g.nombre };
  }
  if (nombre === 'terminar_gasto') {
    const ultimo = typeof e.ultimo_mes === 'string' && esMesValido(e.ultimo_mes) ? e.ultimo_mes : null;
    if (!ultimo || g.tipo === 'puntual') return null;
    // Terminar antes de que empiece es lo mismo que borrarlo.
    if (ultimo < g.mesInicio) return { accion: 'borrar_gasto', gastoId: g.id, nombre: g.nombre };
    return { accion: 'terminar_gasto', gastoId: g.id, mesFin: ultimo, nombre: g.nombre };
  }
  if (nombre === 'borrar_gasto') return { accion: 'borrar_gasto', gastoId: g.id, nombre: g.nombre };
  if (nombre === 'pagar_gasto') {
    const mes = typeof e.mes === 'string' && esMesValido(e.mes) ? e.mes : actual;
    if (g.tipo === 'reserva' || mes < actual) return null;
    // De una tarjeta se paga el total, no cada compra (Fede, 4/11).
    if (g.grupoId && gastos.find((t) => t.id === g.grupoId)?.tarjeta) return null;
    return { accion: 'pagar', gastoId: g.id, mes, nombre: g.nombre, ...cuentaDe(e.cuenta_id) };
  }
  if (nombre === 'usar_reserva') {
    const monto = aCentavos(e.monto);
    if (!monto || g.tipo !== 'reserva') return null;
    const nota = typeof e.nota === 'string' ? e.nota.slice(0, 100) : '';
    return { accion: 'usar_reserva', gastoId: g.id, monto, nota, nombre: g.nombre, ...cuentaDe(e.cuenta_id) };
  }
  return null;
}

/** Cliente de Claude; se reemplaza en los tests. */
export class ClienteIa {
  private cliente: Anthropic | null = null;

  configurado(): boolean {
    return !!process.env.ANTHROPIC_API_KEY;
  }

  /**
   * `reglas` (herramientas + reglas, igual para todos) va con caché: lo leído de caché cuesta
   * un décimo (Fede, 31/12). `datos` es lo de cada persona y va después, sin caché.
   */
  async preguntar(reglas: string, datos: string, messages: Anthropic.MessageParam[]): Promise<Anthropic.Message> {
    this.cliente ??= new Anthropic();
    return this.cliente.messages.create({
      model: MODELO_IA,
      max_tokens: 4000,
      output_config: { effort: 'low' },
      system: [
        { type: 'text', text: reglas, cache_control: { type: 'ephemeral' } },
        { type: 'text', text: datos },
      ],
      tools: HERRAMIENTAS,
      tool_choice: { type: 'auto' },
      messages,
    });
  }
}
