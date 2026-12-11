// 2.35.0 · Reportes › Planillas (solo administradores):
//  - Costos por tarea: horas × valor hora + extras × valor hora × 1,5, por tarea, con filtros de periodo, sociedad y finca (PDF y Excel).
//  - Planilla por departamento: PDF con un resumen por finca (primera hoja) y el detalle por empleado de cada sociedad.
import { h, clear, toast, elegir, diaHoy, ahoraTxt, normalizar, fmtMoney2, fmtCant } from './util.js';
import { verDocumento } from './ui.js';
import { cargarFuentes, paginasReporte, paginasTablas } from './draw.js';
import { celdaTxt } from './rep_calc.js';
import { planillaMontos, planillaCostos } from './sync.js';
import { descargar, xlsx } from './files.js';
import { puede } from './users.js';
import * as D from './planillas_data.js';

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const ini = (iso) => iso.slice(0, 8) + '01';
const finMes = (iso) => { const d = new Date(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)), 0); return `${iso.slice(0, 8)}${String(d.getDate()).padStart(2, '0')}`; };
const txtRango = (a, b) => `del ${D.fmtDMA(a)} al ${D.fmtDMA(b)}`;

/** Periodos que se ofrecen (semanas de viernes a jueves). */
export function periodos(hoy) {
  const sem = D.semanaDe(hoy), ant = D.semanaDe(D.sumarDias(sem.desde, -1));
  const m0 = ini(hoy), mAntFin = D.sumarDias(m0, -1), mAnt = ini(mAntFin);
  const anio = Number(hoy.slice(0, 4)), cos0 = Number(hoy.slice(5, 7)) >= 10 ? `${anio}-10-01` : `${anio - 1}-10-01`;
  const nm = (iso) => MESES[Number(iso.slice(5, 7)) - 1];
  return [
    { k: 'sem', etq: 'Esta semana', desde: sem.desde, hasta: hoy < sem.hasta ? hoy : sem.hasta, det: D.semanaTexto(sem) },
    { k: 'ant', etq: 'Semana anterior', desde: ant.desde, hasta: ant.hasta, det: D.semanaTexto(ant) },
    { k: 'mes', etq: `Este mes (${nm(hoy)})`, desde: m0, hasta: hoy, det: txtRango(m0, hoy) },
    { k: 'mant', etq: `Mes anterior (${nm(mAnt)})`, desde: mAnt, hasta: finMes(mAnt), det: txtRango(mAnt, finMes(mAnt)) },
    { k: 'cos', etq: 'Toda la cosecha', desde: cos0, hasta: hoy, det: txtRango(cos0, hoy) }
  ];
}

/** Suma las filas del servidor (sociedad, finca, tarea) por tarea, con los filtros elegidos. */
export function costosPorTarea(filas, soc, fin) {
  const sel = (filas || []).filter((r) => (!soc || normalizar(r.sociedad) === normalizar(soc)) && (!fin || normalizar(r.finca) === normalizar(fin)));
  const m = new Map();
  sel.forEach((r) => {
    const k = r.tarea || '(sin tarea)';
    const x = m.get(k) || { tarea: k, horas: 0, extras: 0, ordinario: 0, extrasMonto: 0, costo: 0 };
    x.horas += Number(r.horas) || 0; x.extras += Number(r.extras) || 0; x.ordinario += Number(r.ordinario) || 0;
    x.extrasMonto += Number(r.extrasMonto) || 0; x.costo += Number(r.costo) || 0;
    m.set(k, x);
  });
  const lista = [...m.values()].sort((a, b) => b.costo - a.costo || a.tarea.localeCompare(b.tarea, 'es'));
  const tot = lista.reduce((t, x) => ({ horas: t.horas + x.horas, extras: t.extras + x.extras, ordinario: t.ordinario + x.ordinario, extrasMonto: t.extrasMonto + x.extrasMonto, costo: t.costo + x.costo }),
    { horas: 0, extras: 0, ordinario: 0, extrasMonto: 0, costo: 0 });
  return { lista, tot, sel };
}

export function crearRepPlanillas({ abrir, volver }) {
  const hoy = () => diaHoy();
  let per = periodos(hoy())[0], soc = '', fin = '';
  let costos = null, error = '', cargando = false, claveCarga = '';
  const el = h('div', { class: 'rep-pl' });
  const cab = h('header', { class: 'cab-sub' }, h('button', { type: 'button', class: 'atras', 'aria-label': 'Volver', onclick: () => volver() }, '‹'), h('h1', null, 'Planillas · administración'));

  async function cargar(forzar = false) {
    const k = per.desde + '|' + per.hasta;
    if (cargando || (!forzar && costos && claveCarga === k)) return;
    cargando = true; error = ''; pintar();
    const r = await planillaCostos(per.desde, per.hasta);
    cargando = false;
    if (r.error) { error = r.error; costos = null; } else { costos = r.filas; claveCarga = k; }
    pintar();
  }

  const sociedades = () => [...new Set((costos || []).map((r) => r.sociedad))].sort((a, b) => a.localeCompare(b, 'es'));
  const fincas = () => [...new Set((costos || []).filter((r) => !soc || normalizar(r.sociedad) === normalizar(soc)).map((r) => r.finca))].sort((a, b) => a.localeCompare(b, 'es'));
  const filtroTxt = () => `${soc || 'Todas las sociedades'} · ${fin || 'todas las fincas'}`;

  function sel(titulo, valor, fn) {
    return h('button', { type: 'button', class: 'selector', onclick: fn }, h('span', { class: 'sel-texto' }, valor), h('span', { class: 'sel-flecha', 'aria-hidden': 'true' }, '▾'));
  }
  async function elegirPeriodo() {
    const v = await elegir('Periodo', periodos(hoy()).map((p) => ({ etiqueta: p.etq, detalle: p.det, valor: p.k })), { buscar: false });
    if (!v) return;
    per = periodos(hoy()).find((p) => p.k === v); cargar(true);
  }
  async function elegirSoc() {
    const v = await elegir('Sociedad', [{ etiqueta: 'Todas las sociedades', valor: '*' }, ...sociedades().map((s) => ({ etiqueta: s, valor: s }))], { buscar: false });
    if (!v) return; soc = v === '*' ? '' : v; fin = ''; pintar();
  }
  async function elegirFin() {
    const v = await elegir('Finca', [{ etiqueta: 'Todas las fincas', valor: '*' }, ...fincas().map((s) => ({ etiqueta: s, valor: s }))], { buscar: fincas().length > 8 });
    if (!v) return; fin = v === '*' ? '' : v; pintar();
  }

  // ---------- Costos por tarea ----------
  const COLS = [{ t: 'Tarea', tipo: 'txt', izq: true }, { t: 'Horas', tipo: 'dec' }, { t: 'Horas extra', tipo: 'dec' }, { t: 'Costo', tipo: 'mon' }, { t: '% del total', tipo: 'pcta' }];
  function repCostos() {
    const { lista, tot } = costosPorTarea(costos, soc, fin);
    return {
      titulo: 'Costo de mano de obra por tarea', vertical: true, unaHoja: true, graficos: [],
      subtitulos: [`${per.etq} · ${per.det}`, filtroTxt(), 'Costo = horas × valor hora + horas extra × valor hora × 1,5 (sin cargas sociales). Solo días enviados por los encargados.'],
      cols: COLS,
      filas: [...lista.map((x) => ({ v: [x.tarea, x.horas, x.extras, x.costo, tot.costo > 0 ? x.costo / tot.costo : null] })),
        { v: ['TOTAL', tot.horas, tot.extras, tot.costo, tot.costo > 0 ? 1 : null], negrita: true, fondo: '#C9E2D1' }],
      lista, tot
    };
  }
  async function pdfCostos() {
    const rep = repCostos(); if (!rep.lista.length) return toast('No hay horas enviadas en ese periodo con esos filtros.');
    await cargarFuentes();
    verDocumento({ titulo: rep.titulo, paginas: paginasReporte(rep, `Generado ${ahoraTxt()} · Fuente: planillas enviadas`, { graficos: false }),
      nombrePdf: `Costos_por_tarea_${per.desde.replace(/-/g, '')}_${per.hasta.replace(/-/g, '')}.pdf`, ancho: true, maxPaginas: 4, intro: rep.subtitulos[0] });
  }
  function excelCostos() {
    const rep = repCostos(); if (!rep.lista.length) return toast('No hay horas enviadas en ese periodo con esos filtros.');
    const n = (v) => ({ n: Math.round(v * 100) / 100, dec: true });
    const filas = [[rep.titulo], [rep.subtitulos[0]], [rep.subtitulos[1]], [], ['Tarea', 'Horas', 'Horas extra', 'Salario ordinario', 'Salario extra', 'Costo', '% del total'],
      ...rep.lista.map((x) => [x.tarea, n(x.horas), n(x.extras), n(x.ordinario), n(x.extrasMonto), n(x.costo), rep.tot.costo > 0 ? n(x.costo / rep.tot.costo * 100) : '']),
      ['TOTAL', n(rep.tot.horas), n(rep.tot.extras), n(rep.tot.ordinario), n(rep.tot.extrasMonto), n(rep.tot.costo), n(100)],
      [], ['Detalle por sociedad y finca'], ['Sociedad', 'Finca', 'Tarea', 'Horas', 'Horas extra', 'Costo', 'Empleados', 'Días'],
      ...costosPorTarea(costos, soc, fin).sel.map((r) => [r.sociedad, r.finca, r.tarea, n(r.horas), n(r.extras), n(r.costo), r.empleados, r.dias])];
    descargar(new Blob([xlsx('Costos por tarea', filas)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `Costos_por_tarea_${per.desde.replace(/-/g, '')}_${per.hasta.replace(/-/g, '')}.xlsx`);
    toast('Se descargó el Excel.');
  }
  function tablaCostos(rep) {
    const t = h('table', { class: 'tabla-rep' });
    t.append(h('thead', null, h('tr', null, ...rep.cols.map((c, i) => h('th', { class: i === 0 ? 'fija' : '' }, c.t)))));
    const b = h('tbody');
    rep.filas.forEach((r) => b.append(h('tr', { class: r.negrita ? 'total' : '' }, ...r.v.map((v, i) => h('td', { class: (i === 0 ? 'fija' : 'der') }, celdaTxt(rep.cols[i], v))))));
    t.append(b);
    return h('div', { class: 'tabla-scroll' }, t);
  }

  // ---------- Planilla por departamento ----------
  async function pdfDepartamentos() {
    toast('Calculando la planilla…', 2000);
    const r = await planillaMontos(per.desde, per.hasta);
    if (r.error) return toast('No se pudo: ' + r.error, 5000);
    const filas = r.filas.filter((f) => (!soc || normalizar(f.sociedad) === normalizar(soc)) && (!fin || normalizar(f.finca) === normalizar(fin)));
    if (!filas.length) return toast('No hay empleados con esos filtros.');
    await cargarFuentes();
    const paginas = paginasTablas(tablasDepartamento(filas, per, filtroTxt()), 842, 595);
    verDocumento({ titulo: 'Planilla por departamento', paginas, nombrePdf: `Planilla_por_departamento_${per.desde.replace(/-/g, '')}_${per.hasta.replace(/-/g, '')}.pdf`, ancho: true, maxPaginas: 12, intro: `${per.etq} · ${per.det}` });
  }

  function pintar() {
    clear(el);
    if (!puede('todos')) { el.append(h('p', { class: 'nota' }, 'Solo administradores.')); return; }
    el.append(h('div', { class: 'tarjeta' },
      h('p', { class: 'etiqueta' }, 'Periodo'), sel('Periodo', `${per.etq} · ${per.det}`, elegirPeriodo),
      h('p', { class: 'etiqueta' }, 'Sociedad'), sel('Sociedad', soc || 'Todas las sociedades', elegirSoc),
      h('p', { class: 'etiqueta' }, 'Finca'), sel('Finca', fin || 'Todas las fincas', elegirFin)));
    // Costos por tarea
    const caja = h('div', { class: 'tarjeta' }, h('h3', null, '💰 Costos por tarea'));
    if (cargando) caja.append(h('p', { class: 'nota' }, 'Calculando…'));
    else if (error) caja.append(h('p', { class: 'estado aviso' }, '⚠ ' + error), h('button', { type: 'button', class: 'btn-texto', onclick: () => cargar(true) }, 'Reintentar'));
    else if (costos) {
      const rep = repCostos();
      if (!rep.lista.length) caja.append(h('p', { class: 'nota' }, 'No hay horas enviadas en ese periodo con esos filtros.'));
      else {
        caja.append(h('p', { class: 'nota' }, `Total ₡${fmtMoney2(rep.tot.costo)} · ${fmtCant(rep.tot.horas)} h normales · ${fmtCant(rep.tot.extras)} h extra`), tablaCostos(rep),
          h('p', { class: 'nota' }, 'Costo = horas × valor hora + horas extra × valor hora × 1,5. Sin cargas sociales. Solo cuenta los días que enviaron los encargados.'),
          h('div', { class: 'fila-botones' },
            h('button', { type: 'button', class: 'btn-texto primario', onclick: pdfCostos }, 'Compartir PDF'),
            h('button', { type: 'button', class: 'btn-texto', onclick: excelCostos }, 'Descargar Excel')));
      }
    }
    el.append(caja);
    // Planilla por departamento
    el.append(h('div', { class: 'tarjeta' }, h('h3', null, '📄 Planilla por departamento'),
      h('p', { class: 'nota' }, 'Primera hoja: resumen por departamento (finca). Después, una hoja por sociedad con el detalle de cada empleado, subtotal por departamento y total. Usa el periodo, la sociedad y la finca elegidos arriba.'),
      h('button', { type: 'button', class: 'btn-texto primario ancho-total', onclick: pdfDepartamentos }, 'Generar PDF')));
  }

  function tarjetaHub() {
    return h('div', { class: 'fuente toque hub-fuente', role: 'button', tabindex: '0', onclick: () => { abrir(); cargar(false); pintar(); } },
      h('div', { class: 'fuente-cab' }, h('h3', null, '📋 Planillas · administración')),
      h('p', { class: 'sub' }, 'Costos por tarea · Planilla por departamento'),
      h('span', { class: 'hub-flecha', 'aria-hidden': 'true' }, '›'));
  }

  pintar();
  return { el, cab, tarjetaHub, reiniciar() { per = periodos(hoy())[0]; soc = ''; fin = ''; costos = null; claveCarga = ''; pintar(); } };
}

/** Tablas para paginasTablas: resumen por departamento + una tabla de detalle por sociedad. */
export function tablasDepartamento(filas, per, filtro) {
  const m = (v) => fmtMoney2(v || 0), c = (v) => fmtCant(v || 0);
  const sum = (a, k) => a.reduce((t, x) => t + (Number(x[k]) || 0), 0);
  const porSoc = new Map();
  filas.forEach((f) => { if (!porSoc.has(f.sociedad)) porSoc.set(f.sociedad, new Map()); const g = porSoc.get(f.sociedad); if (!g.has(f.finca)) g.set(f.finca, []); g.get(f.finca).push(f); });
  const socs = [...porSoc.keys()].sort((a, b) => a.localeCompare(b, 'es'));
  const encDe = (a) => [...new Set(a.map((x) => x.encargado).filter(Boolean))].join(' / ') || '—';
  const montos = (a) => [c(sum(a, 'horas')), c(sum(a, 'extras')), m(sum(a, 'ordinario')), m(sum(a, 'extrasMonto')), m(sum(a, 'bruto')), m(sum(a, 'ccss')), m(sum(a, 'deducciones')), m(sum(a, 'neto')), m(sum(a, 'cesantia'))];
  const gen = `Generado ${ahoraTxt()} · ${filtro}`;
  const col = (titulo, ancho, o = {}) => ({ titulo, ancho, ...o });
  // Resumen
  const colsR = [col('Sociedad / departamento', 210), col('Encargado', 82), col('Empl.', 28, { centro: true }), col('Horas', 40, { derecha: true }), col('Horas extra', 34, { derecha: true }),
    col('Salario ord.', 62, { derecha: true }), col('Salario extra', 56, { derecha: true }), col('Bruto', 62, { derecha: true }), col('CCSS', 56, { derecha: true }), col('Deducc.', 46, { derecha: true }),
    col('Neto', 62, { derecha: true }), col('Cesantía', 56, { derecha: true })];
  const filasR = [];
  socs.forEach((s) => {
    const g = porSoc.get(s), todos = [...g.values()].flat();
    filasR.push({ negrita: true, fondo: '#E8F1EB', celdas: [s, '', String(todos.length), ...montos(todos)] });
    [...g.keys()].sort((a, b) => a.localeCompare(b, 'es')).forEach((f) => { const a = g.get(f); filasR.push({ fondo: '#FFFFFF', celdas: ['    ' + f, encDe(a), String(a.length), ...montos(a)] }); });
  });
  filasR.push({ negrita: true, fondo: '#C9E2D1', celdas: ['TOTAL GENERAL', '', String(filas.length), ...montos(filas)] });
  const tablas = [{ titulos: [['Planilla por departamento · resumen', 14], [`${per.etq} · ${per.det}`, 9], [gen, 8]], columnas: colsR, filas: filasR,
    nota: 'Extras a valor hora × 1,5 · CCSS 10,83 % · Cesantía 5,333 % · Neto = bruto − CCSS − deducciones. Calculado con las horas que enviaron los encargados; no incluye monto adicional ni préstamos o ahorro de la asociación.' }];
  // Detalle por sociedad
  const colsD = [col('Cód.', 30, { centro: true }), col('Nombre', 150), col('Horas norm.', 42, { derecha: true }), col('Valor hora', 50, { derecha: true }), col('Salario ord.', 62, { derecha: true }),
    col('Horas extra', 36, { derecha: true }), col('Salario extra', 56, { derecha: true }), col('Deducc.', 50, { derecha: true }), col('CCSS', 56, { derecha: true }), col('Bruto', 62, { derecha: true }),
    col('Neto', 62, { derecha: true }), col('Cesantía', 56, { derecha: true }), col('Notas', 82)];
  const notas = (x) => [x.vacaciones ? `Vac ${x.vacaciones}` : '', x.incCCSS ? `INC CCSS ${x.incCCSS}` : '', x.incINS ? `INC INS ${x.incINS}` : '', x.permisos ? `Perm ${x.permisos}` : '', x.ausencias ? `Aus ${x.ausencias}` : ''].filter(Boolean).join(' · ');
  const fila = (x) => [String(x.num), x.nombre, c(x.horas), m(x.valorHora), m(x.ordinario), c(x.extras), m(x.extrasMonto), m(x.deducciones), m(x.ccss), m(x.bruto), m(x.neto), m(x.cesantia), notas(x)];
  const tot = (etq, a) => ['', etq, c(sum(a, 'horas')), '', m(sum(a, 'ordinario')), c(sum(a, 'extras')), m(sum(a, 'extrasMonto')), m(sum(a, 'deducciones')), m(sum(a, 'ccss')), m(sum(a, 'bruto')), m(sum(a, 'neto')), m(sum(a, 'cesantia')), ''];
  socs.forEach((s) => {
    const g = porSoc.get(s), filasD = [];
    [...g.keys()].sort((a, b) => a.localeCompare(b, 'es')).forEach((f) => {
      const a = g.get(f).slice().sort((x, y) => Number(x.num) - Number(y.num));
      filasD.push({ titulo: `Departamento: ${f} · Encargado: ${encDe(a)}`, negrita: true, fondo: '#E8F1EB', celdas: [] });
      a.forEach((x) => filasD.push({ celdas: fila(x), fondo: '#FFFFFF' }));
      filasD.push({ negrita: true, fondo: '#F4F8F5', celdas: tot(`Subtotal · ${a.length} ${a.length === 1 ? 'empleado' : 'empleados'}`, a) });
    });
    const todos = [...g.values()].flat();
    filasD.push({ negrita: true, fondo: '#C9E2D1', celdas: tot(`TOTAL SOCIEDAD (${todos.length})`, todos) });
    tablas.push({ titulos: [[s, 13], [`Detalle de la planilla por departamento · ${per.etq} · ${per.det}`, 9], [gen, 8]], columnas: colsD, filas: filasD });
  });
  return tablas;
}
