import {
  montoBase,
  proyectar,
  resumenDelMes,
  restanteReserva,
  consumidoPorDias,
  vigente,
} from './balance';
import { sumarMeses, diasDelMes } from './meses';
import { Datos, Gasto } from './tipos';

const USD = (n: number) => Math.round(n * 100);
// 15 de octubre de 2026: mitad de un mes de 31 días.
const hoy = new Date(2026, 9, 15);

function datos(parcial: Partial<Datos> = {}): Datos {
  return {
    perfil: { saldo: USD(1000), ingresoMensual: null },
    gastos: [],
    estados: [],
    usos: [],
    ...parcial,
  };
}

describe('meses', () => {
  it('suma meses cruzando el año', () => {
    expect(sumarMeses('2026-11', 3)).toBe('2027-02');
    expect(sumarMeses('2026-01', -1)).toBe('2025-12');
  });
  it('cuenta los días', () => {
    expect(diasDelMes('2026-10')).toBe(31);
    expect(diasDelMes('2028-02')).toBe(29);
  });
});

describe('vigente', () => {
  const zapatillas: Gasto = {
    id: 'z',
    nombre: 'Zapatillas en cuotas',
    monto: USD(60),
    tipo: 'fijo',
    mesInicio: '2026-06',
    mesFin: '2026-10',
  };
  it('un fijo con vencimiento se ve hasta ese mes', () => {
    expect(vigente(zapatillas, '2026-05')).toBe(false);
    expect(vigente(zapatillas, '2026-08')).toBe(true);
    expect(vigente(zapatillas, '2026-10')).toBe(true);
    expect(vigente(zapatillas, '2026-11')).toBe(false);
  });
  it('un fijo sin vencimiento sigue para siempre', () => {
    expect(vigente({ ...zapatillas, mesFin: null }, '2030-01')).toBe(true);
  });
  it('un puntual vive solo en su mes', () => {
    const cena: Gasto = {
      id: 'c',
      nombre: 'Cena',
      monto: USD(40),
      tipo: 'puntual',
      mesInicio: '2026-10',
    };
    expect(vigente(cena, '2026-10')).toBe(true);
    expect(vigente(cena, '2026-11')).toBe(false);
  });
});

describe('consumidoPorDias', () => {
  // Caso de Fede (30/12/2026): Comida, 800.000 pesos por mes que bajaba con los días, con un
  // uso de 20.000 del 11/12. El 30 le quedaban 25.806; cargó la verdu (23.500) y la reserva
  // volvió a 756.500. Lo que ya bajó cuenta como usado, así quedan 2.306.
  const dia30 = new Date(2026, 11, 30, 20, 58);
  it('lo que bajó con los días y no está en los usos', () => {
    const consumido = consumidoPorDias(80000000, 2000000, '2026-12', dia30);
    expect(consumido).toBe(80000000 - 2000000 - Math.round(80000000 / 31));
    const usado = 2000000 + consumido + 2350000;
    expect(restanteReserva(80000000, 'manual', usado, '2026-12', dia30)).toBe(230645);
  });
  it('si los usos ya pasan lo que bajó, no suma nada', () => {
    expect(consumidoPorDias(USD(200), USD(150), '2026-10', hoy)).toBe(0);
  });
  it('en otro mes no bajó nada', () => {
    expect(consumidoPorDias(USD(200), 0, '2026-11', hoy)).toBe(0);
  });
});

describe('restanteReserva', () => {
  it('proporcional: a mitad de mes queda cerca de la mitad', () => {
    // 31 días, día 15 → quedan 16/31 de 200
    expect(restanteReserva(USD(200), 'proporcional', 0, '2026-10', hoy)).toBe(
      Math.round((USD(200) * 16) / 31),
    );
  });
  it('proporcional: el último día no queda nada', () => {
    expect(
      restanteReserva(
        USD(200),
        'proporcional',
        0,
        '2026-10',
        new Date(2026, 9, 31),
      ),
    ).toBe(0);
  });
  it('manual: resta lo usado y nunca da negativo', () => {
    expect(restanteReserva(USD(200), 'manual', USD(75), '2026-10', hoy)).toBe(
      USD(125),
    );
    expect(restanteReserva(USD(200), 'manual', USD(250), '2026-10', hoy)).toBe(
      0,
    );
  });
  it('en un mes futuro está entera', () => {
    expect(restanteReserva(USD(200), 'proporcional', 0, '2026-11', hoy)).toBe(
      USD(200),
    );
  });
});

describe('proyectar', () => {
  const base = datos({
    perfil: {
      saldo: USD(1000),
      ingresoMensual: { monto: USD(800), diaCobro: 5 },
      ingresoCobradoMes: '2026-10',
    },
    gastos: [
      {
        id: 'alq',
        nombre: 'Alquiler',
        monto: USD(400),
        tipo: 'fijo',
        mesInicio: '2026-01',
      },
      {
        id: 'z',
        nombre: 'Zapatillas en cuotas',
        monto: USD(60),
        tipo: 'fijo',
        mesInicio: '2026-06',
        mesFin: '2026-11',
      },
      {
        id: 'cena',
        nombre: 'Cena',
        monto: USD(40),
        tipo: 'puntual',
        mesInicio: '2026-10',
      },
      {
        id: 'tr',
        nombre: 'Transporte',
        monto: USD(200),
        tipo: 'reserva',
        mesInicio: '2026-10',
        recurrente: true,
        modoReserva: 'manual',
      },
    ],
    estados: [{ gastoId: 'alq', mes: '2026-10', pagado: true }],
    usos: [{ gastoId: 'tr', mes: '2026-10', monto: USD(50) }],
  });

  it('mes actual: saldo menos lo que falta pagar y lo que queda en reservas', () => {
    const [oct] = proyectar(base, hoy, '2026-10');
    // alquiler pagado (0) + zapatillas 60 + cena 40 + transporte 150 = 250
    expect(oct.ingreso).toBe(0);
    expect(oct.totalPendiente).toBe(USD(250));
    expect(oct.balance).toBe(USD(750));
  });

  it('meses futuros: arrancan con el balance anterior, suman el ingreso y restan todo', () => {
    const [, nov, dic] = proyectar(base, hoy, '2026-12');
    // nov: 750 + 800 - (400 + 60 + 200) = 890
    expect(nov.inicio).toBe(USD(750));
    expect(nov.balance).toBe(USD(890));
    // dic: las zapatillas vencieron en noviembre → 890 + 800 - 600 = 1090
    expect(dic.gastos.map((g) => g.gastoId)).toEqual(['alq', 'tr']);
    expect(dic.balance).toBe(USD(1090));
  });

  it('si el ingreso del mes todavía no se cobró, cuenta como pendiente', () => {
    const sinCobrar = {
      ...base,
      perfil: { ...base.perfil, ingresoCobradoMes: '2026-09' },
    };
    expect(proyectar(sinCobrar, hoy, '2026-10')[0].balance).toBe(USD(1550));
  });

  it('ingreso distinto en un mes (Fede, 29/12): el sueldo de noviembre ya cobrado va en 0', () => {
    const conIngreso = {
      ...base,
      perfil: { ...base.perfil, ingresoMeses: [{ mes: '2026-11', monto: 0 }] },
    };
    const [, nov, dic] = proyectar(conIngreso, hoy, '2026-12');
    // nov: 750 + 0 - 660 = 90; dic vuelve al de siempre: 90 + 800 - 600 = 290
    expect(nov.ingreso).toBe(0);
    expect(nov.balance).toBe(USD(90));
    expect(dic.ingreso).toBe(USD(800));
    expect(dic.balance).toBe(USD(290));
  });

  it('el ingreso propio del mes actual se usa mientras no se cobró', () => {
    const datos = {
      ...base,
      perfil: {
        ...base.perfil,
        ingresoCobradoMes: '2026-09',
        ingresoMeses: [{ mes: '2026-10', monto: USD(1000) }],
      },
    };
    expect(proyectar(datos, hoy, '2026-10')[0].ingreso).toBe(USD(1000));
  });

  it('un monto distinto en un mes no cambia los otros meses', () => {
    const conCambio = {
      ...base,
      estados: [
        ...base.estados,
        {
          gastoId: 'alq',
          mes: '2026-11',
          pagado: false,
          montoDelMes: USD(450),
        },
      ],
    };
    const [, nov, dic] = proyectar(conCambio, hoy, '2026-12');
    expect(nov.gastos.find((g) => g.gastoId === 'alq')!.monto).toBe(USD(450));
    expect(dic.gastos.find((g) => g.gastoId === 'alq')!.monto).toBe(USD(400));
  });

  it('pagar un gasto y descontarlo del saldo no mueve el balance', () => {
    const antes = proyectar(base, hoy, '2026-10')[0].balance;
    const despues = proyectar(
      {
        ...base,
        perfil: { ...base.perfil, saldo: base.perfil.saldo - USD(40) },
        estados: [
          ...base.estados,
          { gastoId: 'cena', mes: '2026-10', pagado: true },
        ],
      },
      hoy,
      '2026-10',
    )[0].balance;
    expect(despues).toBe(antes);
  });
});

describe('resumenDelMes', () => {
  it('un mes pasado no se proyecta', () => {
    expect(resumenDelMes(datos(), hoy, '2026-09')).toBeNull();
  });
  it('sin gastos ni ingreso, el balance es el saldo', () => {
    expect(resumenDelMes(datos(), hoy, '2027-03')!.balance).toBe(USD(1000));
  });
});

describe('cambios de monto desde un mes', () => {
  // Fede, 22/10: la tarjeta la bajó desde diciembre; octubre y noviembre no cambian.
  const tarjeta: Gasto = {
    id: 't',
    nombre: 'Tarjeta',
    monto: USD(300),
    tipo: 'fijo',
    mesInicio: '2026-03',
    cambiosMonto: [
      { desde: '2027-02', monto: USD(150) },
      { desde: '2026-12', monto: USD(200) },
    ],
  };
  it('rige el último cambio que ya empezó, sin importar el orden', () => {
    expect(montoBase(tarjeta, '2026-05')).toBe(USD(300));
    expect(montoBase(tarjeta, '2026-11')).toBe(USD(300));
    expect(montoBase(tarjeta, '2026-12')).toBe(USD(200));
    expect(montoBase(tarjeta, '2027-01')).toBe(USD(200));
    expect(montoBase(tarjeta, '2027-02')).toBe(USD(150));
  });
  it('la proyección usa el monto de cada mes y el monto del mes le gana', () => {
    const [oct, nov, dic, ene] = proyectar(
      datos({
        gastos: [tarjeta],
        estados: [
          { gastoId: 't', mes: '2027-01', pagado: false, montoDelMes: USD(250) },
        ],
      }),
      hoy,
      '2027-01',
    );
    expect(oct.totalPendiente).toBe(USD(300));
    expect(nov.totalPendiente).toBe(USD(300));
    expect(dic.totalPendiente).toBe(USD(200));
    expect(ene.totalPendiente).toBe(USD(250));
    expect(ene.balance).toBe(USD(1000 - 300 - 300 - 200 - 250));
  });
});

describe('grupos (la Visa del mes)', () => {
  // Caso de Fede: una Visa que estima en 300 y le va cargando los gastos que hace con la tarjeta.
  const visa: Gasto = { id: 'v', nombre: 'Visa', monto: USD(300), tipo: 'grupo', mesInicio: '2026-10', mesFin: '2026-11' };
  const cena: Gasto = { id: 'c', nombre: 'Cena', monto: USD(80), tipo: 'puntual', mesInicio: '2026-10', grupoId: 'v' };
  const zapas: Gasto = { id: 'z', nombre: 'Zapatillas', monto: USD(60), tipo: 'fijo', mesInicio: '2026-10', mesFin: '2026-12', grupoId: 'v' };
  const nafta: Gasto = { id: 'n', nombre: 'Nafta', monto: USD(250), tipo: 'puntual', mesInicio: '2026-11', grupoId: 'v' };

  it('vale lo estimado mientras lo cargado no llega, y lo cargado cuando se pasa', () => {
    const [oct, nov, dic] = proyectar(datos({ gastos: [visa, cena, zapas, nafta] }), hoy, '2026-12');
    expect(oct.gastos.map((l) => l.gastoId)).toEqual(['v']);
    expect(oct.gastos[0]).toMatchObject({ monto: USD(300), sumaItems: USD(140), pendiente: USD(300) });
    expect(oct.gastos[0].items?.map((i) => i.gastoId)).toEqual(['c', 'z']);
    expect(nov.gastos[0]).toMatchObject({ monto: USD(310), sumaItems: USD(310) });
    // En diciembre la Visa ya terminó: la cuota de las zapatillas cuenta suelta, no se pierde.
    expect(dic.gastos.map((l) => [l.gastoId, l.monto])).toEqual([['z', USD(60)]]);
    expect([oct.balance, nov.balance, dic.balance]).toEqual([USD(700), USD(390), USD(330)]);
  });

  it('pagar un gasto de adentro lo descuenta del grupo; pagar el grupo cubre todo', () => {
    const conZapasPagas = datos({
      perfil: { saldo: USD(940), ingresoMensual: null },
      gastos: [visa, cena, zapas],
      estados: [{ gastoId: 'z', mes: '2026-10', pagado: true }],
    });
    const [oct] = proyectar(conZapasPagas, hoy, '2026-10');
    expect(oct.gastos[0].pendiente).toBe(USD(240));
    expect(oct.balance).toBe(USD(700));

    const visaPaga = datos({
      perfil: { saldo: USD(700), ingresoMensual: null },
      gastos: [visa, cena, zapas],
      estados: [{ gastoId: 'v', mes: '2026-10', pagado: true }],
    });
    const [octPaga] = proyectar(visaPaga, hoy, '2026-10');
    expect(octPaga.gastos[0].pendiente).toBe(0);
    expect(octPaga.gastos[0].items?.every((i) => i.pagado)).toBe(true);
    expect(octPaga.balance).toBe(USD(700));
  });

  it('un grupo sin estimado vale lo que suma', () => {
    const resumen = { ...visa, monto: 0, mesFin: '2026-10' };
    const r = resumenDelMes(datos({ gastos: [resumen, cena, zapas] }), hoy, '2026-10');
    expect(r?.gastos[0]).toMatchObject({ monto: USD(140), pendiente: USD(140) });
    expect(r?.balance).toBe(USD(860));
  });
});
