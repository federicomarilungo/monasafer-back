// Tipos del motor de cálculo. Montos en centavos (enteros) y meses como 'AAAA-MM'.

export type Mes = string;

/**
 * `grupo` junta gastos adentro (la Visa del mes): se paga entero o cada gasto por separado.
 * Vale lo que suman sus gastos, o lo estimado (`monto`) si es más.
 */
export type TipoGasto = 'puntual' | 'fijo' | 'reserva' | 'grupo';
export type ModoReserva = 'proporcional' | 'manual';

export interface Gasto {
  id: string;
  nombre: string;
  monto: number;
  tipo: TipoGasto;
  /** Mes en que se creó. Un puntual vive solo en este mes. */
  mesInicio: Mes;
  /** Último mes en que se ve un fijo (vencimiento). Sin valor: indefinido. */
  mesFin?: Mes | null;
  /** Solo reservas. Default: proporcional. */
  modoReserva?: ModoReserva;
  /**
   * Mes desde el que una reserva es manual, si antes bajaba sola: los meses anteriores
   * siguen contando como proporcionales (consumida entera) en el historial.
   */
  manualDesde?: Mes | null;
  /** Las reservas se repiten todos los meses como un fijo si es true. */
  recurrente?: boolean;
  /**
   * Cambios de monto desde un mes en adelante ("la tarjeta baja desde diciembre"), así
   * editar no reescribe los meses anteriores.
   */
  cambiosMonto?: CambioMonto[];
  /**
   * Grupo al que pertenece (un puntual o fijo cargado "adentro" de la Visa). En un mes en
   * que su grupo no está vigente, cuenta suelto: nunca se pierde un gasto.
   */
  grupoId?: string | null;
}

export interface CambioMonto {
  desde: Mes;
  monto: number;
}

/** Estado de un gasto en un mes puntual (meses_gasto). */
export interface EstadoMes {
  gastoId: string;
  mes: Mes;
  pagado: boolean;
  /** Si en ese mes el monto es distinto al del gasto. */
  montoDelMes?: number | null;
}

export interface UsoReserva {
  gastoId: string;
  mes: Mes;
  monto: number;
}

export interface Perfil {
  /** Plata real en cuenta hoy. */
  saldo: number;
  ingresoMensual?: { monto: number; diaCobro: number } | null;
  /**
   * Ingreso distinto en un mes puntual (Fede, 29/12): el sueldo de enero que ya cobraste en
   * diciembre queda en 0, o un mes con aguinaldo. Manda sobre `ingresoMensual` ese mes.
   */
  ingresoMeses?: IngresoDelMes[] | null;
  /** Último mes cuyo ingreso ya se sumó al saldo. */
  ingresoCobradoMes?: Mes | null;
}

export interface IngresoDelMes {
  mes: Mes;
  monto: number;
}

/** Plata que entró aparte del ingreso mensual (ya está sumada al saldo). */
export interface IngresoExtra {
  mes: Mes;
  monto: number;
}

export interface Datos {
  perfil: Perfil;
  gastos: Gasto[];
  estados: EstadoMes[];
  usos: UsoReserva[];
  /** Ingresos extra (del mes actual alcanza): cuentan como "del mes" al partir el balance. */
  ingresosExtra?: IngresoExtra[];
}

export interface LineaGasto {
  gastoId: string;
  nombre: string;
  tipo: TipoGasto;
  /** Monto del gasto en ese mes. */
  monto: number;
  pagado: boolean;
  /** Lo que todavía resta del balance (0 si está pagado). */
  pendiente: number;
  /** Solo reservas: lo usado en el mes. */
  usado?: number;
  /** Solo grupos: los gastos de adentro ese mes (ya no aparecen sueltos). */
  items?: LineaGasto[];
  /** Solo grupos: lo que suman los gastos de adentro. */
  sumaItems?: number;
}

export interface ResumenMes {
  mes: Mes;
  /** Balance con que arranca el mes (para el actual, el saldo real). */
  inicio: number;
  /** Ingreso que se suma en el cálculo del mes (0 si ya se cobró). */
  ingreso: number;
  gastos: LineaGasto[];
  totalPendiente: number;
  /** Lo que sobra a fin de mes: el ahorro. */
  balance: number;
}
