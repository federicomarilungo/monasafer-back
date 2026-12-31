import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

// Montos en centavos (enteros) y meses 'AAAA-MM'. Ver proyecto/README.md.

@Schema({ _id: false })
export class IngresoMensual {
  @Prop({ required: true }) monto: number;
  @Prop({ required: true, min: 1, max: 31 }) diaCobro: number;
}

/** Ingreso distinto en un mes puntual (Fede, 29/12): 0 si ese sueldo ya se cobró antes. */
@Schema({ _id: false })
export class IngresoMes {
  @Prop({ required: true }) mes: string;
  @Prop({ required: true }) monto: number;
}

export const MONEDAS = ['USD', 'ARS', 'EUR', 'MXN', 'CLP', 'COP', 'UYU', 'PEN', 'BRL'];
export const IDIOMAS = ['es', 'en'];

/** Usos gratis de lo premium que le quedan a quien no paga (S1). */
@Schema({ _id: false })
export class UsosGratis {
  @Prop({ default: 3 }) metricas: number;
  @Prop({ default: 10 }) asistente: number;
}

@Schema({ collection: 'usuarios', timestamps: true })
export class Usuario {
  @Prop({ required: true, unique: true, lowercase: true, trim: true })
  email: string;
  /** null = la cuenta entra solo con Google. */
  @Prop({ type: String, default: null }) hashClave: string | null;
  /** `sub` de la cuenta de Google vinculada. */
  @Prop({ type: String, default: null }) googleSub: string | null;
  /** Los tokens emitidos antes de esta fecha no valen (al vincular Google a una cuenta con contraseña). */
  @Prop({ type: Date, default: null }) sesionesDesde: Date | null;
  /** sha256 del código del último link de recupero, y hasta cuándo vale. */
  @Prop({ type: String, default: null }) recuperoHash: string | null;
  @Prop({ type: Date, default: null }) recuperoVence: Date | null;
  @Prop({ default: '' }) nombre: string;
  @Prop({ default: 'USD', enum: MONEDAS }) moneda: string;
  @Prop({ default: 'es', enum: IDIOMAS }) idioma: string;
  /** Moneda en la que se valúa el cajón de bananas (null: la de la cuenta). */
  @Prop({ type: String, default: null }) monedaCajon: string | null;
  /** Qué dólar usa para pasar pesos y dólares (Fede, 20/11): clave de dolarapi, default MEP. */
  @Prop({ type: String, default: null }) dolar: string | null;
  /** Premium vale hasta esta fecha (la renueva cada pago de la suscripción). */
  @Prop({ type: Date, default: null }) premiumHasta: Date | null;
  @Prop({ type: SchemaFactory.createForClass(UsosGratis), default: () => ({}) })
  usosGratis: UsosGratis;
  @Prop({ default: 0 }) saldo: number;
  @Prop({ type: SchemaFactory.createForClass(IngresoMensual), default: null })
  ingresoMensual: IngresoMensual | null;
  @Prop({ type: String, default: null }) ingresoCobradoMes: string | null;
  @Prop({ type: [SchemaFactory.createForClass(IngresoMes)], default: [] })
  ingresoMeses: IngresoMes[];
  /** Cómo se llama la cuenta principal cuando hay otras (default "Cuenta principal"). */
  @Prop({ default: '' }) nombreCuentaPrincipal: string;
}
export type UsuarioDoc = HydratedDocument<Usuario>;
export const UsuarioSchema = SchemaFactory.createForClass(Usuario);
UsuarioSchema.index(
  { googleSub: 1 },
  { unique: true, partialFilterExpression: { googleSub: { $type: 'string' } } },
);

@Schema({ collection: 'gastos', timestamps: true })
export class GastoDb {
  @Prop({ type: Types.ObjectId, required: true, index: true })
  usuarioId: Types.ObjectId;
  @Prop({ required: true, trim: true }) nombre: string;
  @Prop({ default: '' }) emoji: string;
  @Prop({ required: true }) monto: number;
  @Prop({ required: true, enum: ['puntual', 'fijo', 'reserva', 'grupo'] }) tipo: string;
  /** Grupo (otro gasto de tipo `grupo`, ej. la Visa) en el que está cargado este gasto. */
  @Prop({ type: Types.ObjectId, default: null, index: true }) grupoId: Types.ObjectId | null;
  /**
   * Solo grupos: si tiene marca, el grupo es una tarjeta de crédito (Fede, 4/11). Lo de
   * adentro no se paga por separado: se paga el total.
   */
  @Prop({ type: String, default: null, enum: ['visa', 'mastercard', 'amex', 'otra', null] })
  tarjeta: string | null;
  @Prop({ required: true }) mesInicio: string;
  @Prop({ type: String, default: null }) mesFin: string | null;
  @Prop({ type: String, default: null, enum: ['proporcional', 'manual', null] })
  modoReserva: string | null;
  /** Mes desde el que la reserva es manual si antes bajaba sola (ver motor). */
  @Prop({ type: String, default: null }) manualDesde: string | null;
  @Prop({ default: false }) recurrente: boolean;
  /** Cambios de monto desde un mes (ver motor): editar no toca los meses anteriores. */
  @Prop({ type: [{ desde: String, monto: Number, _id: false }], default: [] })
  cambiosMonto: { desde: string; monto: number }[];
  @Prop({ default: false, index: true }) archivado: boolean;
  /** Cuándo se archivó, para el historial. Los viejos no lo tienen: se usa updatedAt. */
  @Prop({ type: Date, default: null }) archivadoEn: Date | null;
}
export type GastoDoc = HydratedDocument<GastoDb>;
export const GastoSchema = SchemaFactory.createForClass(GastoDb);

@Schema({ collection: 'meses_gasto', timestamps: true })
export class MesGasto {
  @Prop({ type: Types.ObjectId, required: true, index: true })
  usuarioId: Types.ObjectId;
  @Prop({ type: Types.ObjectId, required: true }) gastoId: Types.ObjectId;
  @Prop({ required: true }) mes: string;
  @Prop({ default: false }) pagado: boolean;
  @Prop({ type: Date, default: null }) pagadoEn: Date | null;
  /** Monto descontado del saldo al pagar (para devolverlo si se desmarca). */
  @Prop({ default: 0 }) montoPagado: number;
  /** De qué cuenta salió el pago (null: la principal, que es `Usuario.saldo`). */
  @Prop({ type: Types.ObjectId, default: null }) cuentaId: Types.ObjectId | null;
  /** Lo que salió en la moneda de esa cuenta (`montoPagado` es lo mismo en la de la persona). */
  @Prop({ type: Number, default: null }) cantidadPagada: number | null;
  /** Pagado sin restar de ninguna cuenta (Fede, 6/11): desmarcarlo no devuelve nada. */
  @Prop({ default: false }) sinSaldo: boolean;
  @Prop({ type: Number, default: null }) montoDelMes: number | null;
}
export const MesGastoSchema = SchemaFactory.createForClass(MesGasto);
MesGastoSchema.index({ gastoId: 1, mes: 1 }, { unique: true });

@Schema({ collection: 'usos_reserva', timestamps: true })
export class UsoReservaDb {
  @Prop({ type: Types.ObjectId, required: true, index: true })
  usuarioId: Types.ObjectId;
  @Prop({ type: Types.ObjectId, required: true }) gastoId: Types.ObjectId;
  @Prop({ required: true }) mes: string;
  @Prop({ required: true }) monto: number;
  @Prop({ default: '' }) nota: string;
  /** De qué cuenta salió (null: la principal) y cuánto en su moneda. */
  @Prop({ type: Types.ObjectId, default: null }) cuentaId: Types.ObjectId | null;
  @Prop({ type: Number, default: null }) cantidad: number | null;
  /** Usado sin restar de ninguna cuenta (Fede, 6/11): borrarlo no devuelve nada. */
  @Prop({ default: false }) sinSaldo: boolean;
  /**
   * Lo que la reserva bajó con los días hasta que pasó a "cargo cada uso" (Fede, 30/12). Es
   * sin saldo: esa plata ya se fue de la cuenta en la vida real.
   */
  @Prop({ default: false }) porDias: boolean;
}
export const UsoReservaSchema = SchemaFactory.createForClass(UsoReservaDb);

/** Plata que entró aparte del ingreso mensual (se suma al saldo al cargarla). */
@Schema({ collection: 'ingresos_extra', timestamps: true })
export class IngresoExtraDb {
  @Prop({ type: Types.ObjectId, required: true, index: true })
  usuarioId: Types.ObjectId;
  @Prop({ required: true }) mes: string;
  @Prop({ required: true }) monto: number;
  @Prop({ default: '' }) detalle: string;
  /** A qué cuenta entró (null: la principal, que es `Usuario.saldo`). */
  @Prop({ type: Types.ObjectId, default: null }) cuentaId: Types.ObjectId | null;
  /** Lo que entró en la moneda de esa cuenta; `monto` es lo mismo en la moneda de la persona. */
  @Prop({ type: Number, default: null }) cantidad: number | null;
}
export const IngresoExtraSchema = SchemaFactory.createForClass(IngresoExtraDb);

/**
 * Otra cuenta donde está parte del saldo (Mercado Pago, efectivo, dólares). La principal
 * no es una de estas: es `Usuario.saldo`, así quien no usa cuentas no ve nada distinto.
 * El saldo que mira el motor es la principal más estas, pasadas a la moneda de la persona.
 */
@Schema({ collection: 'cuentas', timestamps: true })
export class Cuenta {
  @Prop({ type: Types.ObjectId, required: true, index: true })
  usuarioId: Types.ObjectId;
  @Prop({ required: true, trim: true }) nombre: string;
  @Prop({ default: '' }) emoji: string;
  @Prop({ required: true, enum: MONEDAS }) moneda: string;
  /** Centavos de `moneda`. */
  @Prop({ default: 0 }) saldo: number;
  @Prop({ default: false }) archivada: boolean;
}
export const CuentaSchema = SchemaFactory.createForClass(Cuenta);

/** Suscripción premium pagada por la web (S8). Una por cada intento de suscribirse. */
@Schema({ collection: 'suscripciones', timestamps: true })
export class Suscripcion {
  @Prop({ type: Types.ObjectId, required: true, index: true })
  usuarioId: Types.ObjectId;
  @Prop({ required: true, default: 'mercadopago' }) proveedor: string;
  @Prop({ type: String, default: null, index: true }) externoId: string | null;
  /** Plan de MP que se creó para esta persona; la suscripción nace de ahí. */
  @Prop({ type: String, default: null, index: true }) planId: string | null;
  /** pending · authorized · paused · cancelled (los de Mercado Pago). */
  @Prop({ default: 'pending' }) estado: string;
  @Prop({ required: true }) monto: number;
  @Prop({ required: true }) moneda: string;
  @Prop({ type: Date, default: null }) proximoCobro: Date | null;
}
export const SuscripcionSchema = SchemaFactory.createForClass(Suscripcion);

/** Una llamada a la IA: tokens y costo estimado, para el tope diario (S3). */
@Schema({ collection: 'uso_ia', timestamps: true })
export class UsoIa {
  @Prop({ type: Types.ObjectId, required: true, index: true })
  usuarioId: Types.ObjectId;
  @Prop({ required: true, index: true }) dia: string;
  @Prop({ required: true }) modelo: string;
  @Prop({ default: 0 }) entrada: number;
  @Prop({ default: 0 }) salida: number;
  /** Tokens de entrada leídos de la caché (cuestan un décimo) y escritos en ella (1,25×). */
  @Prop({ default: 0 }) cacheLeida: number;
  @Prop({ default: 0 }) cacheEscrita: number;
  @Prop({ default: 0 }) costoUsd: number;
}
export const UsoIaSchema = SchemaFactory.createForClass(UsoIa);
