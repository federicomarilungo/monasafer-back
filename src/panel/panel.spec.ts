import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { AppModule } from '../app.module';
import { Correo } from '../auth/correo';
import { esAdminPanel } from './admins';
import { RegistroUso, areaDe } from './registro';
import { VigiaService } from './vigia.service';

jest.setTimeout(60000);

describe('panel de uso', () => {
  let mongo: MongoMemoryServer;
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let registro: RegistroUso;
  let vigia: VigiaService;
  const correos: string[] = [];
  let admin: string;
  let otro: string;

  beforeAll(async () => {
    process.env.AUTH_SECRET = 's'.repeat(40);
    process.env.PANEL_ADMINS = 'jefa@test.com';
    mongo = await MongoMemoryServer.create();
    const mod = await Test.createTestingModule({
      imports: [AppModule.crear(mongo.getUri('monasafer'))],
    }).compile();
    app = mod.createNestApplication();
    await app.init();
    registro = mod.get(RegistroUso);
    vigia = mod.get(VigiaService);
    jest.spyOn(mod.get(Correo), 'enviar').mockImplementation(async (_p, asunto) => {
      correos.push(asunto);
      return true;
    });
    http = request(app.getHttpServer());
    const reg = async (email: string) =>
      (await http.post('/auth/registro').send({ email, clave: 'clave-larga-1' }).expect(201)).body;
    const a = await reg('jefa@test.com');
    admin = a.token;
    expect(a.perfil.panel).toBe(true);
    const o = await reg('otro@test.com');
    otro = o.token;
    expect(o.perfil.panel).toBeUndefined();
  });

  afterAll(async () => {
    await app.close();
    await mongo.stop();
    delete process.env.PANEL_ADMINS;
  });

  const como = (t: string) => ({ Authorization: `Bearer ${t}` });

  it('solo lo ve un admin: a los demás les dice que no existe', async () => {
    await http.get('/panel').set(como(otro)).expect(404);
    await http.get('/panel').expect(401);
    expect(esAdminPanel('JEFA@test.com ')).toBe(true);
    expect(esAdminPanel('otro@test.com')).toBe(false);
  });

  it('cuenta usuarios, quién entró y a qué partes', async () => {
    await http
      .post('/gastos')
      .set(como(otro))
      .send({ nombre: 'Alquiler', monto: 50000, tipo: 'fijo', mesInicio: '2026-10' })
      .expect(201);
    await http.get('/datos').set(como(otro)).expect(200);
    const r = await http.get('/panel').set(como(admin)).expect(200);
    const p = r.body;
    expect(p.usuarios.total).toBe(2);
    expect(p.usuarios.nuevos.hoy).toBe(2);
    expect(p.usuarios.activos.hoy).toBe(2);
    expect(p.usuarios.porDia).toHaveLength(30);
    const o = p.usuarios.lista.find((u: { email: string }) => u.email === 'otro@test.com');
    expect(o).toMatchObject({ gastos: 1, diasActivos: 1, premium: null });
    const areas = Object.fromEntries(
      p.uso.areasSemana.map((a: { area: string; personas: number }) => [a.area, a.personas]),
    );
    expect(areas.gastos).toBe(1);
    expect(areas.datos).toBe(1);
    expect(areas.panel).toBeUndefined();
    expect(p.uso.gastosPorTipo.fijo).toBe(1);
    expect(p.mona.porDia).toHaveLength(30);
    expect(p.mona.credito.cargadoUsd).toBe(20);
    expect(p.salud.base).toBe(true);
    expect(p.salud.semana.pedidos).toBeGreaterThanOrEqual(2);
    expect(p.salud.horas.length).toBeGreaterThanOrEqual(1);
  });

  it('anota los errores 500 y avisa por mail si son muchos', async () => {
    for (let i = 0; i < 6; i++)
      registro.anotar({ metodo: 'GET', ruta: '/datos', estado: 500, ms: 30, mensaje: 'se rompió' });
    const avisos = await vigia.revisar();
    expect(avisos).toContain('errores');
    expect(correos.some((c) => c.includes('errores'))).toBe(true);
    // No repite el aviso enseguida.
    expect(await vigia.revisar()).not.toContain('errores');
    const p = (await http.get('/panel').set(como(admin)).expect(200)).body;
    expect(p.salud.errores[0]).toMatchObject({ ruta: '/datos', estado: 500, mensaje: 'se rompió' });
  });

  it('sabe de qué parte es cada ruta', () => {
    expect(areaDe('/gastos/abc/meses/2026-10/pagar')).toBe('pagar');
    expect(areaDe('/gastos/abc/usos')).toBe('usos');
    expect(areaDe('/cajon/bolsillos?x=1')).toBe('cajon');
    expect(areaDe('/asistente')).toBe('asistente');
  });
});
