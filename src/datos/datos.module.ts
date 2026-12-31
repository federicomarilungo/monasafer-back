import { Module } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { MongooseModule } from '@nestjs/mongoose';
import { Tokens } from '../auth/tokens';
import { SESIONES, UsuarioGuard } from '../auth/usuario.guard';
import { SinDuplicadosInterceptor } from '../auth/sin-duplicados.interceptor';
import { VerificadorGoogle } from '../auth/google';
import { Correo } from '../auth/correo';
import {
  Cuenta,
  CuentaSchema,
  GastoDb,
  GastoSchema,
  IngresoExtraDb,
  IngresoExtraSchema,
  MesGasto,
  MesGastoSchema,
  UsoReservaDb,
  UsoReservaSchema,
  Suscripcion,
  SuscripcionSchema,
  UsoIa,
  UsoIaSchema,
  Usuario,
  UsuarioSchema,
} from './esquemas';
import { MonasaferController } from './monasafer.controller';
import { MonasaferService } from './monasafer.service';
import { PremiumController } from '../premium/premium.controller';
import { PremiumService } from '../premium/premium.service';
import { MercadoPago } from '../premium/mercadopago';
import { ClienteIa } from '../premium/asistente';
import {
  Bolsillo,
  BolsilloSchema,
  GrupoCajon,
  GrupoCajonSchema,
  MovimientoCajon,
  MovimientoCajonSchema,
} from '../cajon/esquemas';
import { CajonController } from '../cajon/cajon.controller';
import { CajonService } from '../cajon/cajon.service';
import { FuenteCotizaciones } from '../cajon/cotizaciones';
import { FuenteMercados } from '../cajon/mercados';
import { Comentario, ComentarioSchema } from '../comentarios/esquemas';
import { ComentariosController } from '../comentarios/comentarios.controller';
import { ComentariosService } from '../comentarios/comentarios.service';
import { ResumenSemanalService } from '../comentarios/resumen.service';
import { PanelController } from '../panel/panel.controller';
import { PanelService } from '../panel/panel.service';
import { RegistroInterceptor, RegistroUso } from '../panel/registro';
import { VigiaService } from '../panel/vigia.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Usuario.name, schema: UsuarioSchema },
      { name: GastoDb.name, schema: GastoSchema },
      { name: MesGasto.name, schema: MesGastoSchema },
      { name: UsoReservaDb.name, schema: UsoReservaSchema },
      { name: IngresoExtraDb.name, schema: IngresoExtraSchema },
      { name: Cuenta.name, schema: CuentaSchema },
      { name: Suscripcion.name, schema: SuscripcionSchema },
      { name: UsoIa.name, schema: UsoIaSchema },
      { name: Bolsillo.name, schema: BolsilloSchema },
      { name: MovimientoCajon.name, schema: MovimientoCajonSchema },
      { name: GrupoCajon.name, schema: GrupoCajonSchema },
      { name: Comentario.name, schema: ComentarioSchema },
    ]),
  ],
  controllers: [
    MonasaferController,
    PremiumController,
    CajonController,
    ComentariosController,
    PanelController,
  ],
  providers: [
    MonasaferService,
    PremiumService,
    CajonService,
    ComentariosService,
    ResumenSemanalService,
    RegistroUso,
    PanelService,
    VigiaService,
    FuenteCotizaciones,
    FuenteMercados,
    MercadoPago,
    ClienteIa,
    { provide: Tokens, useFactory: () => Tokens.desdeEntorno() },
    { provide: SESIONES, useExisting: MonasaferService },
    VerificadorGoogle,
    Correo,
    { provide: APP_GUARD, useClass: UsuarioGuard },
    { provide: APP_INTERCEPTOR, useClass: RegistroInterceptor },
    { provide: APP_INTERCEPTOR, useClass: SinDuplicadosInterceptor },
  ],
})
export class DatosModule {}
