// Pestaña «Planillas»: el encargado registra las horas de su gente por día (empleado por empleado) y envía el día completo.
import { h, clear, toast, aviso, elegir, dialogo, normalizar, fmtCant, diaHoy, fmtMoney2 } from './util.js';
import { db, configurado } from './store.js';
import { nombreUsuario, puede } from './users.js';
import { tarjeta, etiqueta, banda, selector, boton, pedirMotivo, verDocumento } from './ui.js';
import { planillaDatos, planillaAnular, planillaMontos, payloadPlanilla, encolar, pendientes } from './sync.js';
import { paginasPlanilla, paginasTablas, cargarFuentes } from './draw.js';
import * as D from './planillas_data.js';

export function crearPlanillas(nav) {
  const raiz = h('div', { class: 'pagina' });
  let datos = null, cargando = false, ultimaCarga = 0, errorCarga = '';
  let soc = '', fin = '', dia = diaHoy();
  let modo = null, tareaSel = '', marcas = null; // 2.36.0: «por tarea» (normal) o «por persona»
  const uk = (k) => 'pl_' + k + '_' + normalizar(nombreUsuario() || '_');
  const norm = normalizar;
  const key = () => D.claveDia(dia, soc, fin);
  const leer = () => { datos = db.get(uk('datos'), null); };

  // ---------- Datos del servidor ----------
  async function cargar(forzar = false) {
    if (!configurado() || cargando) return;
    if (!forzar && Date.now() - ultimaCarga < 60000) return;
    cargando = true; ultimaCarga = Date.now();
    const hoy = diaHoy();
    const desde = D.sumarDias(hoy, -21); // 3 semanas: cubre la semana anterior y los domingos que se revisan
    const r = await planillaDatos(desde, hoy);
    cargando = false;
    if (r.error) { errorCarga = r.error; if (!raiz.hidden) pintar(); return; }
    errorCarga = '';
    datos = { t: Date.now(), empleados: r.empleados || [], tareasFinca: r.tareasFinca || [], registros: r.registros || [], incapacidades: r.incapacidades || [], admin: !!r.admin, aviso: r.aviso || '', desde, hasta: hoy };
    db.set(uk('datos'), datos);
    if (!raiz.hidden) pintar();
  }

  // ---------- Borradores y envíos ----------
  const draftAll = () => db.get(uk('draft'), {});
  const draftDia = () => draftAll()[key()] || {};
  /** Borrador del día + los empleados que siguen incapacitados (cubiertos por una incapacidad ya registrada) ya llenos. */
  function borradorConInc(emps) {
    const dr = { ...draftDia() };
    emps.forEach((e) => {
      if (dr[e.num]) return;
      const i = D.incapacidadDe(datos.incapacidades, e.num, dia);
      if (i) dr[e.num] = { estadoDia: 'INCAPACIDAD', lineas: [], extras: 0, tareaExtra: '', nota: '', inc: { tipo: i.tipo, boleta: i.boleta || '', hasta: i.hasta }, auto: true };
    });
    return dr;
  }
  const guardarEntrada = (num, e) => { const d = draftAll(); (d[key()] = d[key()] || {})[num] = e; db.set(uk('draft'), d); };
  // Cambios hechos en la fila (tarea, horas, extras) que todavía NO están marcados como «Listo».
  const wipAll = () => db.get(uk('wip'), {});
  const wipDia = () => wipAll()[key()] || {};
  const guardarWip = (num, e) => { const d = wipAll(); (d[key()] = d[key()] || {})[num] = e; db.set(uk('wip'), d); };
  const quitarWip = (num) => { const d = wipAll(); if (d[key()]) { delete d[key()][num]; db.set(uk('wip'), d); } };
  const quitarEntrada = (num) => { const d = draftAll(); if (d[key()]) { delete d[key()][num]; db.set(uk('draft'), d); } };
  const copia = (x) => JSON.parse(JSON.stringify(x));
  const tareasAct = () => D.tareasDeFinca(datos.tareasFinca, soc, fin);
  /** Tarea de siempre de esta persona (si no existe en la finca de hoy, queda vacía). */
  function tareaDeSiempre(emp) {
    const u = (db.get(uk('ult_tarea'), {}) || {})[emp.num] || '';
    return tareasAct().includes(u) ? u : '';
  }
  /** Fila del día cargada de entrada: tarea de siempre, horas sugeridas y extras en 0. */
  const baseEntrada = (emp) => ({ estadoDia: 'TRABAJO', lineas: [{ tarea: tareaDeSiempre(emp), horas: D.horasSugeridas(emp.horas) }], extras: 0, tareaExtra: '', nota: '', inc: null });
  function filaActual(emp, dr) {
    if (dr[emp.num]) return { en: dr[emp.num], listo: true, auto: !!dr[emp.num].auto };
    return { en: wipDia()[emp.num] || baseEntrada(emp), listo: false, auto: false };
  }
  /** Aplica un cambio a la fila; si estaba en «Listo» vuelve a pendiente para que se confirme otra vez. */
  function cambiar(emp, fn) {
    const dr = borradorConInc([emp]); const cur = filaActual(emp, dr);
    if (cur.auto) return;
    const en = copia(cur.en); fn(en);
    if (cur.listo) quitarEntrada(emp.num);
    guardarWip(emp.num, en); pintar();
  }
  /** Marca la fila como «Listo» (la valida igual que antes). */
  function marcarListo(emp) {
    const dr = borradorConInc([emp]); const cur = filaActual(emp, dr);
    if (cur.listo) { if (cur.auto) return toast('Tiene una incapacidad registrada. Toque el nombre para cambiarla.', 4000); quitarEntrada(emp.num); guardarWip(emp.num, copia(cur.en)); return pintar(); }
    const en = copia(cur.en); en.inc = en.inc || null;
    if (D.conHoras(D.estadoDeEntrada(en))) {
      if (!en.lineas.some((l) => Number(l.horas) > 0) && !(Number(en.extras) > 0)) { /* día sin labor: permitido, como antes */ }
      if (Number(en.extras) > 0 && !en.tareaExtra) en.tareaExtra = (en.lineas.find((l) => l.tarea) || {}).tarea || '';
      else if (!(Number(en.extras) > 0)) en.tareaExtra = '';
    }
    const err = D.validarEntrada(en);
    if (err) return toast(`${emp.nombre}: ${err}`, 5000);
    en.lineas = en.lineas.filter((l, i) => l.horas > 0 || (i === 0 && en.lineas.length === 1));
    guardarEntrada(emp.num, en); quitarWip(emp.num);
    const ut = db.get(uk('ult_tarea'), {}) || {}; const t1 = D.estadoDeEntrada(en) === 'TRABAJO' && en.lineas.find((l) => l.horas > 0); if (t1) { ut[emp.num] = t1.tarea; db.set(uk('ult_tarea'), ut); }
    pintar();
  }
  const enviadosLocal = () => db.get(uk('enviados'), {});
  const colaTiene = (k) => pendientes().some((p) => p.formato === 'planilla' && D.claveDia(p.dia, p.sociedad, p.finca) === k);
  const regsDe = (d, s, f) => (datos ? datos.registros : []).filter((r) => r.dia === d && norm(r.sociedad) === norm(s) && norm(r.finca) === norm(f) && r.estado !== 'ANULADO');
  /** ¿El día ya fue enviado? (confirmado por la hoja, o enviado desde este teléfono y todavía en cola/por confirmar). */
  function estadoDia() {
    const regs = regsDe(dia, soc, fin);
    if (regs.length) return { bloqueado: true, entradas: D.entradasDeRegistros(regs), enCola: false, usuario: regs[0].usuario };
    const k = key(), env = enviadosLocal(), loc = env[k];
    if (loc) {
      if (colaTiene(k) || !datos || loc.t > datos.t - 120000) return { bloqueado: true, entradas: loc.entradas, enCola: colaTiene(k), usuario: loc.usuario };
      delete env[k]; db.set(uk('enviados'), env); // el administrador lo anuló
    }
    return { bloqueado: false };
  }

  // ---------- Selección ----------
  function ajustarSeleccion() {
    const emps = datos ? datos.empleados : [];
    const socs = D.sociedadesDe(emps, dia);
    if (!socs.some((s) => norm(s) === norm(soc))) { const g = db.get(uk('soc'), ''); soc = socs.find((s) => norm(s) === norm(g)) || (socs.length === 1 ? socs[0] : ''); }
    const fincas = soc ? D.fincasDe(emps, soc, dia) : [];
    if (!fincas.some((f) => norm(f) === norm(fin))) { const g = db.get(uk('finca'), ''); fin = fincas.find((f) => norm(f) === norm(g)) || (fincas.length === 1 ? fincas[0] : ''); }
  }
  const diasElegibles = () => D.diasElegibles(diaHoy());
  const enviadoLocalFn = (d, s, f) => { const k = D.claveDia(d, s, f); return !!enviadosLocal()[k] || colaTiene(k); };
  const ctxAtraso = () => ({ empleados: datos.empleados, registros: datos.registros, enviadoLocal: enviadoLocalFn });
  /** Fincas del encargado con días anteriores (hasta 3 atrás) sin enviar. Los administradores no reciben este aviso. */
  const atrasados = () => (!datos || datos.admin || puede('config') ? [] : D.atrasadasDe(datos, enviadoLocalFn, diaHoy()));
  const ya = (d, s, f) => D.enviadoEn(datos ? datos.registros : [], d, s, f) || enviadoLocalFn(d, s, f);

  const pickSoc = selector('Seleccione la sociedad', async () => {
    const socs = D.sociedadesDe(datos ? datos.empleados : [], dia);
    const v = await elegir('Sociedad', socs.map((s) => ({ etiqueta: s, valor: s })), { buscar: false });
    if (v === undefined) return; soc = v; fin = ''; tareaSel = ''; marcas = null; db.set(uk('soc'), soc); db.set(uk('finca'), ''); ajustarSeleccion(); pintar();
  });
  const pickFin = selector('Seleccione la finca', async () => {
    if (!soc) return toast('Primero elija la sociedad.');
    const v = await elegir('Finca', D.fincasDe(datos ? datos.empleados : [], soc, dia).map((f) => ({ etiqueta: f, valor: f })), { buscar: false });
    if (v === undefined) return; fin = v; db.set(uk('finca'), fin); tareaSel = ''; marcas = null; pintar();
  });
  const pickDia = selector('Fecha', async () => {
    const hoy = diaHoy(), semHoy = D.semanaDe(hoy).desde;
    const opciones = diasElegibles().slice().reverse().map((d) => ({ etiqueta: D.etiquetaDia(d), valor: d,
      detalle: [d === hoy ? 'Hoy' : (D.semanaDe(d).desde !== semHoy ? 'Semana anterior' : ''), soc && fin ? (ya(d, soc, fin) ? '✓ Enviado' : 'Sin enviar') : ''].filter(Boolean).join(' · ') }));
    const v = await elegir('Día de la planilla', opciones, { buscar: false });
    if (v === undefined) return; dia = v; tareaSel = ''; marcas = null; pintar();
  });

  // ---------- Pantalla ----------
  const chip = (ok, texto) => h('span', { class: 'pl-chip ' + (ok ? 'ok' : 'pend') }, texto || (ok ? '✓ Listo' : 'Pendiente'));
  function pintar() {
    clear(raiz);
    raiz.append(banda('Planillas'));
    if (!configurado()) { raiz.append(h('p', { class: 'estado aviso' }, 'Falta configurar la sincronización (Ajustes). Planillas necesita conexión con la hoja al menos la primera vez.')); return; }
    if (!datos) {
      raiz.append(h('p', { class: 'estado aviso' }, cargando ? 'Descargando empleados…' : (errorCarga || 'Todavía no se han descargado los empleados.')),
        h('button', { type: 'button', class: 'btn-texto primario', onclick: () => cargar(true) }, 'Reintentar'));
      return;
    }
    if (!datos.empleados.length) { raiz.append(h('p', { class: 'estado aviso' }, datos.aviso || 'No hay empleados asignados a su usuario.')); return; }
    ajustarSeleccion();
    if (!diasElegibles().includes(dia)) dia = diaHoy();
    pickSoc.poner(soc); pickFin.poner(fin); pickDia.poner(D.etiquetaDia(dia));
    const atr = atrasados();
    if (atr.length) {
      raiz.append(h('div', { class: 'pl-atraso' }, h('b', null, '⚠ Falta enviar días anteriores'),
        ...atr.map((a) => h('div', { class: 'pl-atraso-f' }, h('span', null, a.finca),
          ...a.dias.slice().reverse().map((d) => h('button', { type: 'button', class: 'pl-atraso-b', onclick: () => { soc = a.sociedad; fin = a.finca; dia = d; db.set(uk('soc'), soc); db.set(uk('finca'), fin); pintar(); } }, 'Llenar ' + D.etiquetaDM(d)))))));
    }
    misFincas();
    raiz.append(tarjeta(etiqueta('Sociedad'), pickSoc, etiqueta('Finca'), pickFin, etiqueta('Fecha'), pickDia));
    if (dia !== diaHoy()) {
      const n = D.diasEntre(dia, diaHoy()), antes = D.semanaDe(dia).desde !== D.semanaDe(diaHoy()).desde;
      raiz.append(h('div', { class: 'pl-diaelegido' }, h('b', null, `📅 Está llenando el ${D.etiquetaDia(dia)}`), h('span', null, `Fue hace ${n === 1 ? '1 día' : n + ' días'}${antes ? ' y es de la semana anterior' : ''}. Hoy es ${D.etiquetaDia(diaHoy())}.`)));
    }
    const sem = D.semanaDe(dia);
    if (errorCarga) raiz.append(h('p', { class: 'estado aviso' }, '⚠ No se pudo actualizar: ' + errorCarga + ' (se usan los datos guardados).'));
    if (!soc || !fin) { raiz.append(h('div', { class: 'resumen' }, D.semanaTexto(sem) + '\nElija la sociedad y la finca.')); pieSemanal(false); return; }
    const emps = D.empleadosDeFinca(datos.empleados, soc, fin, dia);
    const est = estadoDia();
    if (est.bloqueado) return pintarBloqueado(emps, est, sem);
    const dr = borradorConInc(emps);
    const listos = emps.filter((e) => dr[e.num]).length;
    raiz.append(h('div', { class: 'resumen' }, `${D.semanaTexto(sem)}\n${listos} de ${emps.length} empleados listos`));
    if (!D.tareasDeFinca(datos.tareasFinca, soc, fin).length) raiz.append(h('p', { class: 'estado aviso' }, 'Esta finca no tiene tareas en la hoja «Tareas por finca». Avise al administrador.'));
    if (modo === null) modo = db.get(uk('modo'), 'tarea');
    if (modo === 'tarea') pintarPorTarea(emps, dr);
    else {
      raiz.append(h('button', { type: 'button', class: 'pl-modo', onclick: () => { modo = 'tarea'; db.set(uk('modo'), modo); pintar(); } }, '☑ Llenar por tarea (elegir tarea y marcar a varios) ›'));
      emps.forEach((e) => raiz.append(filaRapida(e, dr)));
    }
    if (modo === 'tarea' && tareaSel) return; // mientras marca una tarea, sin «Enviar el día»
    raiz.append(h('div', { class: 'pl-pie' },
      h('div', { class: 'pl-prog' }, h('span', null, `${listos} de ${emps.length} listos`), h('span', null, listos === emps.length ? 'Todo completo' : `Faltan ${emps.length - listos}`)),
      h('div', { class: 'pl-barra' }, h('div', { style: { width: (emps.length ? 100 * listos / emps.length : 0) + '%' } })),
      h('button', { type: 'button', class: 'btn c-verde ancho-total' + (listos === emps.length ? '' : ' casi'), onclick: () => enviar(emps) }, h('span', null, 'Enviar el día'))));
    pieSemanal(true);
  }
  /** Un número con − y + (la cajita también se puede escribir). */
  function stepper(valor, paso, aria, onCambio) {
    const v = Number(valor) || 0;
    const inp = h('input', { class: 'pl-num', type: 'text', inputmode: 'decimal', value: String(v), 'aria-label': aria });
    inp.addEventListener('focus', () => inp.select());
    inp.addEventListener('change', () => { const x = D.numTxt(inp.value); if (Number.isNaN(x) || x < 0 || x > 24) { toast('Escriba solo un número entre 0 y 24.'); inp.value = String(v); return; } onCambio(x); });
    return h('div', { class: 'pl-st' },
      h('button', { type: 'button', class: 'pl-pm', 'aria-label': 'Menos ' + aria, onclick: () => onCambio(Math.max(0, Math.round((v - paso) * 10) / 10)) }, '−'), inp,
      h('button', { type: 'button', class: 'pl-pm', 'aria-label': 'Más ' + aria, onclick: () => onCambio(Math.min(24, Math.round((v + paso) * 10) / 10)) }, '+'));
  }
  const celda = (titulo, ctl) => h('div', { class: 'pl-c' }, h('span', null, titulo), ctl);
  async function pedirTarea(actual) {
    const v = await elegir('Tarea', tareasAct().map((t) => ({ etiqueta: t, valor: t })), { vacio: 'Esta finca no tiene tareas en la hoja.' });
    return v === undefined ? actual : v;
  }
  /** Fila de un empleado: tarea, horas y horas extra a la vista; «Listo» a la derecha; estado y nota adentro. */
  function filaRapida(emp, dr) {
    const cur = filaActual(emp, dr), en = cur.en, est = D.estadoDeEntrada(en);
    const listoBtn = h('button', { type: 'button', class: 'pl-ok' + (cur.listo ? ' on' : ''), 'aria-pressed': String(cur.listo), onclick: () => marcarListo(emp) }, cur.listo ? '✓ Listo' : 'Listo');
    const caja = h('div', { class: 'pl-f ' + (cur.listo ? 'ok' : 'pend') },
      h('button', { type: 'button', class: 'pl-f-cab', onclick: () => editar(emp, en) }, h('b', null, `${emp.num} · ${emp.nombre}${en.nota ? ' *' : ''}`), h('small', null, 'Estado y nota ›')));
    if (!D.conHoras(est)) {
      caja.append(h('div', { class: 'pl-ctl' }, h('span', { class: 'pl-estado' }, detalleEntrada(en).split('\n')[0]), listoBtn));
      return caja;
    }
    const lin = en.lineas;
    const selTarea = (i) => h('button', { type: 'button', class: 'pl-sel' + (lin[i].tarea ? '' : ' vacio'), title: lin[i].tarea || '', onclick: async () => { const t = await pedirTarea(lin[i].tarea); if (t !== lin[i].tarea) cambiar(emp, (x) => { const viejo = x.lineas[i].tarea; x.lineas[i].tarea = t; if (i === 0 && x.tareaExtra === viejo) x.tareaExtra = t; }); } }, (lin[i].tarea || 'Elija tarea') + ' ▾');
    caja.append(h('div', { class: 'pl-ctl' },
      celda('Tarea', selTarea(0)),
      celda('Horas', stepper(lin[0].horas, 1, 'horas', (v) => cambiar(emp, (x) => { x.lineas[0].horas = v; }))),
      celda('Horas extra', stepper(en.extras, 0.5, 'horas extra', (v) => cambiar(emp, (x) => { x.extras = v; if (v > 0 && !x.tareaExtra) x.tareaExtra = x.lineas[0].tarea; }))),
      listoBtn));
    for (let i = 1; i < lin.length; i++) {
      caja.append(h('div', { class: 'pl-ctl pl-ctl2' }, celda('Otra tarea', selTarea(i)),
        celda('Horas', stepper(lin[i].horas, 1, 'horas', (v) => cambiar(emp, (x) => { x.lineas[i].horas = v; }))),
        h('button', { type: 'button', class: 'pl-quitar', 'aria-label': 'Quitar tarea', onclick: () => cambiar(emp, (x) => { x.lineas.splice(i, 1); }) }, '✕')));
    }
    caja.append(h('button', { type: 'button', class: 'pl-mastarea', onclick: () => cambiar(emp, (x) => { x.lineas.push({ tarea: x.lineas[x.lineas.length - 1].tarea, horas: 0 }); }) }, '+ tarea'));
    return caja;
  }
  // ---------- 2.36.0 · Mis fincas de hoy (encargados con más de una finca) ----------
  function fincasDelDia() {
    const out = [];
    D.sociedadesDe(datos.empleados, dia).forEach((s) => D.fincasDe(datos.empleados, s, dia).forEach((f) => {
      const n = D.empleadosDeFinca(datos.empleados, s, f, dia).length; if (n) out.push({ s, f, n });
    }));
    return out;
  }
  function misFincas() {
    if (datos.admin || puede('config')) return;
    const fs = fincasDelDia(); if (fs.length < 2) return;
    const env = fs.filter((x) => ya(dia, x.s, x.f)).length;
    const corto = (s) => s.replace(/^(SOC\.|SOCIEDAD)\s+/i, '').replace(/\s+S\.A\.?$/i, '');
    raiz.append(h('div', { class: 'pl-misf' }, h('b', null, `Mis fincas · ${D.etiquetaDM(dia)}`),
      ...fs.map((x) => {
        const enviada = ya(dia, x.s, x.f), act = norm(x.s) === norm(soc) && norm(x.f) === norm(fin);
        const dd = (draftAll()[D.claveDia(dia, x.s, x.f)]) || {};
        const nl = Object.keys(dd).length;
        return h('button', { type: 'button', class: 'pl-misf-f' + (act ? ' act' : ''), onclick: () => { soc = x.s; fin = x.f; db.set(uk('soc'), soc); db.set(uk('finca'), fin); tareaSel = ''; marcas = null; pintar(); } },
          h('span', { class: 'pl-misf-t' }, h('span', null, x.f), h('small', null, `${corto(x.s)} · ${x.n} ${x.n === 1 ? 'empleado' : 'empleados'}${!enviada && nl ? ` · ${Math.min(nl, x.n)} de ${x.n} listos` : ''}`)),
          h('span', { class: 'pl-chip ' + (enviada ? 'ok' : 'pend') }, enviada ? '✓ Enviado' : 'Sin enviar ›'));
      }),
      h('small', { class: 'pl-misf-pie' }, `${env} de ${fs.length} fincas enviadas`)));
  }
  /** Después de enviar: si al encargado le faltan otras fincas ese día, se lo recuerda. */
  function recordarOtras() {
    if (datos.admin || puede('config')) return;
    const falt = fincasDelDia().filter((x) => !ya(dia, x.s, x.f));
    if (!falt.length) return;
    const sig = falt[0];
    dialogo({ titulo: `✓ Enviado: ${fin}`, cuerpo: [h('p', null, `Todavía ${falt.length === 1 ? 'le falta 1 finca' : 'le faltan ' + falt.length + ' fincas'} el ${D.etiquetaDM(dia)}:`),
      h('div', { class: 'pl-faltan' }, ...falt.map((x) => h('div', null, `${x.f} (${x.s})`)))],
    botones: [{ texto: 'Después' }, { texto: 'Llenar ' + sig.f, clase: 'primario', onclick: () => { soc = sig.s; fin = sig.f; db.set(uk('soc'), soc); db.set(uk('finca'), fin); tareaSel = ''; marcas = null; pintar(); } }] });
  }

  // ---------- 2.36.0 · Llenar por tarea ----------
  const sugDe = (e) => D.horasSugeridas(e.horas);
  const horasEn = (en, t) => (en && en.lineas ? en.lineas.filter((l) => l.tarea === t).reduce((a, l) => a + (Number(l.horas) || 0), 0) : 0);
  const conEstado = (en) => en && D.estadoDeEntrada(en) !== 'TRABAJO';
  function guardarTarea(emp, en) {
    if (en.inc && en.inc.dia) delete en.inc.dia;
    guardarEntrada(emp.num, en); quitarWip(emp.num);
    const t1 = en.lineas.slice().sort((a, b) => b.horas - a.horas).find((l) => l.horas > 0);
    if (t1) { const ut = db.get(uk('ult_tarea'), {}) || {}; ut[emp.num] = t1.tarea; db.set(uk('ult_tarea'), ut); }
  }
  /** Prepara las marcas al elegir una tarea: los que ya la tienen, los que hicieron esa tarea la última vez (sin tarea hoy). */
  function prepararMarcas(emps, dr) {
    marcas = {};
    const ut = db.get(uk('ult_tarea'), {}) || {};
    emps.forEach((e) => {
      const en = dr[e.num];
      if (conEstado(en)) return;
      const hT = horasEn(en, tareaSel), total = en ? D.totalNormales(en) : 0;
      if (hT > 0 || (en && en.tareaExtra === tareaSel && en.extras > 0)) marcas[e.num] = { chk: true, horas: hT, extras: en.tareaExtra === tareaSel ? Number(en.extras) || 0 : 0, tenia: true };
      else if (!en) marcas[e.num] = { chk: ut[e.num] === tareaSel, horas: sugDe(e), extras: 0 };
      else if (total < sugDe(e)) marcas[e.num] = { chk: false, horas: Math.max(0, sugDe(e) - total), extras: 0, resto: true };
    });
  }
  function pintarPorTarea(emps, dr) {
    const tareas = tareasAct();
    const sinTarea = emps.filter((e) => !dr[e.num]);
    const conEst = emps.filter((e) => conEstado(dr[e.num]));
    // Tareas ya asignadas hoy
    const usadas = new Map();
    emps.forEach((e) => { const en = dr[e.num]; if (!en || conEstado(en)) return; new Set(en.lineas.filter((l) => l.horas > 0).map((l) => l.tarea).concat(en.extras > 0 ? [en.tareaExtra] : [])).forEach((t) => usadas.set(t, (usadas.get(t) || 0) + 1)); });
    if (usadas.size) raiz.append(h('div', { class: 'pl-hechas' }, ...[...usadas.entries()].map(([t, n]) => h('button', { type: 'button', class: 'pl-hecha' + (t === tareaSel ? ' act' : ''), onclick: () => { tareaSel = t; prepararMarcas(emps, dr); pintar(); } }, `${t} `, h('b', null, `✓ ${n}`), ' ›'))));
    const selT = h('button', { type: 'button', class: 'pl-tsel' + (tareaSel ? ' on' : ''), onclick: async () => {
      const v = await elegir('Tarea', tareas.map((t) => ({ etiqueta: t, detalle: usadas.get(t) ? `Ya tiene ${usadas.get(t)}` : '', valor: t })), { vacio: 'Esta finca no tiene tareas en la hoja.' });
      if (v === undefined) return; tareaSel = v; prepararMarcas(emps, dr); pintar();
    } }, h('span', null, tareaSel ? `Tarea: ${tareaSel}` : 'Tarea: elegir…'), h('span', { 'aria-hidden': 'true' }, '▾'));
    raiz.append(selT);
    if (!tareaSel) {
      raiz.append(h('p', { class: 'pl-faltan-t' + (sinTarea.length ? '' : ' ok') }, sinTarea.length ? `${sinTarea.length} ${sinTarea.length === 1 ? 'empleado' : 'empleados'} sin tarea. Elija una tarea arriba y marque a quiénes.` : '✓ Todos tienen tarea o estado.'));
      sinTarea.forEach((e) => raiz.append(filaSimple(e, null)));
      if (conEst.length) { raiz.append(h('p', { class: 'pl-sub' }, 'Con estado del día')); conEst.forEach((e) => raiz.append(filaSimple(e, dr[e.num]))); }
      raiz.append(h('button', { type: 'button', class: 'pl-modo', onclick: () => { modo = 'persona'; db.set(uk('modo'), modo); pintar(); } }, 'Ver por persona ›'));
      return;
    }
    if (!marcas) prepararMarcas(emps, dr);
    const ya1 = emps.filter((e) => marcas[e.num] && marcas[e.num].tenia);
    const libres = emps.filter((e) => marcas[e.num] && !marcas[e.num].tenia);
    const otros = emps.filter((e) => dr[e.num] && !conEstado(dr[e.num]) && !marcas[e.num]);
    const n = Object.values(marcas).filter((m) => m.chk).length;
    const todos = libres.length && libres.every((e) => marcas[e.num].chk);
    raiz.append(h('div', { class: 'pl-tcab' }, h('button', { type: 'button', class: 'pl-link', onclick: () => { libres.forEach((e) => { marcas[e.num].chk = !todos; }); pintar(); } }, todos ? 'Desmarcar todos' : 'Marcar todos')));
    if (ya1.length) { raiz.append(h('p', { class: 'pl-sub' }, `Ya en ${tareaSel}`)); ya1.forEach((e) => raiz.append(filaMarca(e))); }
    if (libres.length) { raiz.append(h('p', { class: 'pl-sub' }, 'Sin tarea')); libres.forEach((e) => raiz.append(filaMarca(e))); }
    if (!ya1.length && !libres.length) raiz.append(h('p', { class: 'pl-faltan-t ok' }, 'No quedan empleados sin tarea.'));
    if (otros.length) {
      raiz.append(h('p', { class: 'pl-sub' }, 'Ya con otra tarea (toque para pasarlo a esta)'));
      otros.forEach((e) => { const en = dr[e.num]; raiz.append(h('button', { type: 'button', class: 'pl-mfila otro', onclick: () => moverA(e, en, emps) }, h('span', { class: 'pl-mn' }, `${e.num} · ${e.nombre}`, h('small', null, en.lineas.filter((l) => l.horas > 0).map((l) => `${l.tarea} ${fmtCant(l.horas)} h`).join(' · '))), h('span', { class: 'pl-mflecha' }, '›'))); });
    }
    raiz.append(h('div', { class: 'pl-tbot' },
      h('button', { type: 'button', class: 'btn-texto', onclick: () => { tareaSel = ''; marcas = null; pintar(); } }, 'Cancelar'),
      h('button', { type: 'button', class: 'btn-texto primario', onclick: () => aplicarTarea(emps) }, `OK · ${n} a ${D.codigoTarea(tareaSel) ? tareaSel.replace(/^\d+-/, '') : tareaSel}`)));
  }
  function filaSimple(e, en) {
    return h('div', { class: 'pl-mfila' }, h('span', { class: 'pl-mn' }, `${e.num} · ${e.nombre}${en && en.nota ? ' *' : ''}`, en ? h('small', null, detalleEntrada(en).split('\n')[0]) : null),
      h('button', { type: 'button', class: 'pl-link', onclick: () => editar(e, en || undefined) }, 'Estado ›'));
  }
  function filaMarca(e) {
    const m = marcas[e.num];
    const chk = h('button', { type: 'button', class: 'pl-chk' + (m.chk ? ' on' : ''), role: 'checkbox', 'aria-checked': String(m.chk), 'aria-label': 'Marcar ' + e.nombre, onclick: () => { m.chk = !m.chk; pintar(); } }, m.chk ? '✓' : '');
    const fila = h('div', { class: 'pl-mfila' + (m.chk ? ' on' : '') }, chk,
      h('button', { type: 'button', class: 'pl-mn', onclick: () => { m.chk = !m.chk; pintar(); } }, `${e.num} · ${e.nombre}`, m.resto ? h('small', null, `Le faltan ${fmtCant(m.horas)} h para la jornada`) : null));
    if (m.chk) fila.append(h('div', { class: 'pl-mctl' },
      h('div', { class: 'pl-mc nor' }, h('small', null, 'Normales'), stepper(m.horas, 1, 'horas', (v) => { m.horas = v; pintar(); })),
      h('div', { class: 'pl-mc ext' }, h('small', null, 'Extras'), stepper(m.extras, 0.5, 'horas extra', (v) => { m.extras = v; pintar(); }))));
    else fila.append(h('button', { type: 'button', class: 'pl-link', onclick: () => editar(e) }, 'Estado ›'));
    return fila;
  }
  function aplicarTarea(emps) {
    const dr = borradorConInc(emps); let n = 0; const cambios = [];
    for (const e of emps) {
      const m = marcas[e.num]; if (!m) continue;
      if (!m.chk && !m.tenia) continue;
      const en = dr[e.num] ? copia(dr[e.num]) : { estadoDia: 'TRABAJO', lineas: [], extras: 0, tareaExtra: '', nota: (wipDia()[e.num] || {}).nota || '', inc: null };
      en.lineas = en.lineas.filter((l) => l.tarea !== tareaSel && l.horas > 0);
      if (en.tareaExtra === tareaSel) { en.extras = 0; en.tareaExtra = ''; }
      if (m.chk) {
        en.lineas.push({ tarea: tareaSel, horas: m.horas });
        if (m.extras > 0) { en.extras = m.extras; en.tareaExtra = tareaSel; }
        if (!(m.horas > 0) && !(m.extras > 0)) { toast(`${e.nombre}: póngale horas o desmárquelo.`, 4000); return; }
      }
      const err = D.validarEntrada(en);
      if (err) { toast(`${e.nombre}: ${err}`, 5000); return; }
      cambios.push({ e, en, quitar: !en.lineas.length && !(en.extras > 0) }); if (m.chk) n++;
    }
    cambios.forEach((c) => (c.quitar ? quitarEntrada(c.e.num) : guardarTarea(c.e, c.en)));
    toast(`${tareaSel}: ${n} ${n === 1 ? 'empleado' : 'empleados'}.`);
    tareaSel = ''; marcas = null; pintar();
  }
  function moverA(e, en, emps) {
    const antes = en.lineas.filter((l) => l.horas > 0).map((l) => l.tarea);
    const total = D.totalNormales(en);
    dialogo({ titulo: 'Cambiar de tarea', cuerpo: [h('p', null, `¿Pasar a ${e.nombre} de ${antes.join(' y ') || 'su tarea'} a ${tareaSel}?`), h('p', { class: 'nota' }, `Queda con ${fmtCant(total)} h en ${tareaSel}${en.extras > 0 ? ` y ${fmtCant(en.extras)} h extra` : ''}.`)],
      botones: [{ texto: 'No' }, { texto: 'Sí, pasarlo', clase: 'primario', onclick: () => {
        const nv = copia(en); nv.lineas = [{ tarea: tareaSel, horas: total }]; if (nv.extras > 0) nv.tareaExtra = tareaSel;
        guardarTarea(e, nv); marcas[e.num] = { chk: true, horas: total, extras: nv.extras > 0 ? Number(nv.extras) : 0, tenia: true }; pintar();
      } }] });
  }
  function pieSemanal(hay) {
    const bs = [];
    if (hay) bs.push(boton('Resumen semanal', 'resumen', 'c-azul ancho-total', verSemana));
    bs.push(h('div', { 'data-permiso': 'config' }, boton('Montos de la semana (administración)', 'reportes', 'c-azul ancho-total', verMontos)));
    raiz.append(h('div', { class: 'pl-extra' }, ...bs));
  }

  function pintarBloqueado(emps, est, sem) {
    raiz.append(h('div', { class: 'resumen' }, `${D.semanaTexto(sem)}\n${emps.length} empleados · día enviado`));
    raiz.append(h('div', { class: 'pl-bloq' }, `🔒 El día ${D.fmtDMA(dia)} ya fue enviado${est.usuario ? ' por ' + est.usuario : ''}${est.enCola ? ' (está en cola: se enviará apenas haya Internet)' : ''}. Si hay un error, pida al administrador que lo anule para volver a llenarlo.`));
    emps.forEach((e) => raiz.append(h('button', { type: 'button', class: 'pl-fila bloq', onclick: () => verBloqueado(e, est.entradas[e.num]) },
      h('div', { class: 'pl-tx' }, h('b', null, `🔒 ${e.num} · ${e.nombre}`), h('small', null, D.resumenEntrada(est.entradas[e.num]))))));
    if (puede('anular')) raiz.append(h('div', { class: 'pl-extra' }, boton('Anular este día (administrador)', 'anular', 'c-rojo ancho-total', anularDia)));
    pieSemanal(true);
  }
  function verBloqueado(e, en) {
    dialogo({ titulo: `${e.num} · ${e.nombre}`, cuerpo: [h('p', { class: 'pre' }, detalleEntrada(en)), h('p', { class: 'nota' }, 'Día enviado: solo el administrador puede corregirlo.')] });
  }
  const detalleEntrada = (en) => {
    if (!en) return 'Sin registro.';
    const est = D.estadoDeEntrada(en);
    const nota = en.nota ? `\n📝 ${en.nota}` : '';
    if (est === 'INCAPACIDAD') return `Incapacidad ${en.inc ? en.inc.tipo : ''}${en.inc && en.inc.boleta ? ' · boleta ' + en.inc.boleta : ''}${en.inc && en.inc.hasta ? ' · hasta ' + D.fmtDMA(en.inc.hasta) : ''}${nota}`;
    if (!D.conHoras(est)) return D.estadoTxt(est) + nota;
    const pre = est === 'VACACIONES' ? 'Vacaciones\n' : '';
    if (!D.totalNormales(en) && !(en.extras > 0)) return (pre || 'Sin labor') + nota;
    return pre + [...en.lineas.filter((l) => l.horas > 0).map((l) => `${l.tarea}: ${fmtCant(l.horas)} h`), en.extras > 0 ? `Extras: ${fmtCant(en.extras)} h (${en.tareaExtra})` : ''].filter(Boolean).join('\n') + nota;
  };

  async function anularDia() {
    const motivo = await pedirMotivo({ titulo: 'Anular el día', detalle: `${D.etiquetaDia(dia)}\n${soc}\n${fin}\n\nEl encargado podrá volver a llenarlo y enviarlo.`, placeholder: 'Ej. se registró con una tarea equivocada' });
    if (!motivo) return;
    toast('Anulando…', 1500);
    const r = await planillaAnular({ dia, sociedad: soc, finca: fin, motivo });
    if (r.error) return aviso('No se pudo anular', r.error);
    const env = enviadosLocal(); delete env[key()]; db.set(uk('enviados'), env);
    await cargar(true);
    toast('Día anulado. Ya se puede volver a llenar.', 4000);
    pintar();
  }

  // ---------- Un empleado: adentro solo el estado del día y la nota ----------
  function editar(emp, previoEnt) {
    const tareas = tareasAct();
    const previo = previoEnt || filaActual(emp, borradorConInc([emp])).en;
    const sug = D.horasSugeridas(emp.horas);
    const tVac = tareas.find((t) => D.codigoTarea(t) === '22') || '';
    const estado0 = D.estadoDeEntrada(previo);
    let estado = estado0;
    let nota = previo.nota || '';
    const ic = previo.inc ? { ...previo.inc } : { tipo: '', boleta: '', hasta: dia };
    if (!ic.hasta) ic.hasta = dia;
    const cont = h('div');
    function pintarForm() {
      clear(cont);
      const selEs = selector('Estado del día', async () => {
        const v = await elegir('Estado del día', D.ESTADOS.map((x) => ({ etiqueta: `${x.ic} ${x.t}`, valor: x.v })), { buscar: false });
        if (v !== undefined) { estado = v; pintarForm(); }
      });
      const es = D.ESTADOS.find((x) => x.v === estado); selEs.poner(`${es.ic} ${es.t}`);
      cont.append(etiqueta('Estado del día'), selEs);
      if (estado === 'INCAPACIDAD') {
        const selTipo = selector('Tipo de incapacidad', async () => {
          const v = await elegir('Tipo de incapacidad', [{ etiqueta: 'CCSS', detalle: 'Caja Costarricense de Seguro Social', valor: 'CCSS' }, { etiqueta: 'INS', detalle: 'Riesgos del trabajo', valor: 'INS' }], { buscar: false });
          if (v !== undefined) { ic.tipo = v; pintarForm(); }
        }); selTipo.poner(ic.tipo);
        const bol = h('input', { class: 'campo', type: 'text', maxlength: '40', value: ic.boleta || '', placeholder: 'N° de boleta (opcional)', 'aria-label': 'Número de boleta' });
        bol.addEventListener('input', () => { ic.boleta = bol.value.trim(); });
        const hasta = h('input', { class: 'campo', type: 'date', value: ic.hasta || dia, min: dia, max: D.sumarDias(dia, 60), 'aria-label': 'Incapacidad hasta' });
        hasta.addEventListener('input', () => { ic.hasta = hasta.value || dia; });
        cont.append(etiqueta('Tipo'), selTipo, etiqueta('Boleta'), bol, etiqueta('Hasta (último día de la incapacidad)'), hasta,
          h('p', { class: 'nota' }, 'Si dura varios días, indique el último: los días siguientes quedan llenos solos. Se imprime INC en rojo con 0 horas.'));
      } else if (!D.conHoras(estado)) {
        cont.append(h('p', { class: 'nota' }, `${D.estadoTxt(estado)}: el día queda con 0 horas.`));
      } else {
        cont.append(h('p', { class: 'nota' }, 'La tarea, las horas y las horas extra se cambian afuera, en la fila del empleado.'));
      }
      const nt = h('textarea', { class: 'campo', rows: '2', maxlength: '200', placeholder: 'Nota de este empleado (opcional). Sale al pie de la planilla.', 'aria-label': 'Nota' });
      nt.value = nota;
      nt.addEventListener('input', () => { nota = nt.value; });
      cont.append(etiqueta('Nota'), nt);
    }
    pintarForm();
    dialogo({
      titulo: `${emp.num} · ${emp.nombre}`,
      cuerpo: [cont, h('p', { class: 'nota' }, 'Al guardar queda «Listo». Puede volver a abrirlo y corregirlo hasta que envíe el día.')],
      botones: [{ texto: 'Cancelar' }, { texto: 'Guardar', clase: 'primario', onclick: () => {
        const en = { estadoDia: estado, lineas: [], extras: 0, tareaExtra: '', nota: nota.trim().replace(/\s+/g, ' '), inc: null };
        if (estado === 'INCAPACIDAD') en.inc = { tipo: ic.tipo, boleta: ic.boleta || '', hasta: ic.hasta || dia, dia };
        if (D.conHoras(estado)) {
          if (estado === estado0 && previo.lineas && previo.lineas.length) { en.lineas = previo.lineas.map((l) => ({ ...l })); en.extras = Number(previo.extras) || 0; en.tareaExtra = previo.tareaExtra || ''; }
          else if (estado === 'VACACIONES' && tVac) en.lineas = [{ tarea: tVac, horas: sug }];
          else en.lineas = [{ tarea: tareaDeSiempre(emp), horas: sug }];
          if (en.extras > 0 && !en.tareaExtra) en.tareaExtra = (en.lineas[0] || {}).tarea || '';
        }
        const err = D.validarEntrada(en);
        if (err) { toast(err, 5000); return false; }
        if (en.inc) delete en.inc.dia;
        en.lineas = en.lineas.filter((l, i) => l.horas > 0 || (i === 0 && en.lineas.length === 1));
        guardarEntrada(emp.num, en); quitarWip(emp.num);
        const ut = db.get(uk('ult_tarea'), {}) || {}; const t1 = estado === 'TRABAJO' && en.lineas.find((l) => l.horas > 0); if (t1) { ut[emp.num] = t1.tarea; db.set(uk('ult_tarea'), ut); }
        pintar();
        return true;
      } }]
    });
  }

  // ---------- Enviar el día ----------
  function enviar(emps) {
    if (estadoDia().bloqueado) return pintar();
    const dr = borradorConInc(emps);
    const faltan = emps.filter((e) => !dr[e.num]);
    if (faltan.length) {
      dialogo({ titulo: '⚠ Por procesar', cuerpo: [
        h('p', null, `No se puede enviar el día. ${faltan.length === 1 ? 'Falta 1 empleado' : 'Faltan ' + faltan.length + ' empleados'} por procesar:`),
        h('div', { class: 'pl-faltan' }, ...faltan.map((e) => h('div', null, `${e.num} · ${e.nombre}`))),
        h('p', { class: 'nota' }, 'Guárdelos y vuelva a presionar «Enviar el día».')], botones: [{ texto: 'Entendido', clase: 'primario' }] });
      return;
    }
    const tn = emps.reduce((t, e) => t + D.totalNormales(dr[e.num]), 0), te = emps.reduce((t, e) => t + (D.conHoras(dr[e.num].estadoDia) ? Number(dr[e.num].extras) || 0 : 0), 0);
    const inc = emps.filter((e) => D.estadoDeEntrada(dr[e.num]) !== 'TRABAJO' && D.estadoDeEntrada(dr[e.num]) !== 'VACACIONES').length;
    const falt = datos.admin || puede('config') ? [] : D.diasFaltantes(ctxAtraso(), soc, fin, diaHoy(), dia);
    const unir = (a) => (a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' y ' + a[a.length - 1]);
    dialogo({ titulo: '¿Enviar el día?', cuerpo: [
      falt.length ? h('div', { class: 'pl-atraso' }, h('b', null, `⚠ Falta enviar: ${unir(falt.slice().reverse().map(D.etiquetaDM))}.`), h('span', null, 'Si no la envía, esas horas quedarán sin registrar.')) : null,
      h('p', null, `${D.etiquetaDia(dia)} · ${emps.length} empleados · ${fmtCant(tn)} h normales · ${fmtCant(te)} h extra${inc ? ` · ${inc} sin horas (incapacidad, permiso o ausencia)` : ''}.`),
      h('p', { class: 'pl-rojo' }, 'Después de enviar, el día queda bloqueado y solo un administrador podrá corregirlo.'),
      h('p', null, '¿Está seguro de que todo está correcto?')],
    botones: [{ texto: 'No, revisar' }, ...(falt.length ? [{ texto: 'Elegir el ' + D.etiquetaDM(falt[falt.length - 1]), onclick: () => { dia = falt[falt.length - 1]; pintar(); } }] : []), { texto: 'Sí, enviar', clase: 'primario', onclick: () => {
      const empleados = emps.map((e) => D.empleadoParaEnvio(e.num, dr[e.num], dia));
      const k = key();
      encolar(payloadPlanilla({ reportId: `PLA|${k}|${Date.now()}`, dia, sociedad: soc, finca: fin, empleados }));
      const env = enviadosLocal(); env[k] = { t: Date.now(), entradas: dr, usuario: nombreUsuario() }; db.set(uk('enviados'), env);
      const d = draftAll(); delete d[k]; db.set(uk('draft'), d);
      const w = wipAll(); delete w[k]; db.set(uk('wip'), w);
      toast('Día enviado. Queda bloqueado.', 4000);
      tareaSel = ''; marcas = null;
      pintar();
      setTimeout(recordarOtras, 400);
    } }] });
  }

  // ---------- Reportes ----------
  async function elegirSemana() {
    const hoy = D.semanaDe(diaHoy()), ant = D.semanaDe(D.sumarDias(hoy.desde, -1));
    return elegir('Semana', [{ etiqueta: 'Esta semana', detalle: D.semanaTexto(hoy), valor: hoy }, { etiqueta: 'Semana anterior', detalle: D.semanaTexto(ant), valor: ant }], { buscar: false });
  }
  async function verSemana() {
    const sem = await elegirSemana(); if (!sem) return;
    // Empleados de esta finca con vigencia en algún día de la semana (si lo trasladaron a mitad, sale en cada finca solo con sus días).
    const emps = []; const vistos = new Set();
    D.empleadosDeFinca(datos.empleados, soc, fin).filter((e) => e.desde <= sem.hasta && (!e.hasta || e.hasta >= sem.desde)).forEach((e) => { if (!vistos.has(e.num)) { vistos.add(e.num); emps.push(e); } });
    const porDia = {};
    sem.dias.forEach((d) => {
      let ent = D.entradasDeRegistros(regsDe(d, soc, fin));
      if (!Object.keys(ent).length) { const loc = enviadosLocal()[D.claveDia(d, soc, fin)]; if (loc) ent = loc.entradas; }
      porDia[d] = ent;
    });
    const notas = [];
    const empleados = emps.map((e) => {
      const pd = {}; let conNota = false;
      sem.dias.forEach((d) => {
        const en = porDia[d][e.num]; if (!en) return;
        const est = D.estadoDeEntrada(en);
        const ppal = en.lineas.slice().sort((a, b) => b.horas - a.horas)[0];
        pd[d] = { estado: est, tarea: ppal ? D.codigoTarea(ppal.tarea) : '', horas: D.totalNormales(en), tareaExtra: D.codigoTarea(en.tareaExtra), extras: D.conHoras(est) ? Number(en.extras) || 0 : 0 };
        let txt = en.nota || '';
        if (est === 'INCAPACIDAD' && en.inc) txt = `INC ${en.inc.tipo}${en.inc.boleta ? ' boleta ' + en.inc.boleta : ''}${en.inc.hasta && en.inc.hasta > d ? ' hasta ' + D.fmtDM(en.inc.hasta) : ''}${en.nota ? ' — ' + en.nota : ''}`;
        else if (est === 'PERMISO' || est === 'AUSENTE') txt = `${D.estadoTxt(est)}${en.nota ? ' — ' + en.nota : ''}`;
        if (en.nota) conNota = true;
        if (txt && (en.nota || est === 'INCAPACIDAD')) notas.push({ num: e.num, nombre: e.nombre, dia: d, texto: txt, nota: !!en.nota });
      });
      return { num: e.num, nombre: e.nombre, porDia: pd, conNota };
    });
    await cargarFuentes();
    const paginas = paginasPlanilla({ sociedad: soc, finca: fin, encargado: nombreUsuario(), desde: sem.desde, hasta: sem.hasta, dias: sem.dias, empleados, notas, tareas: D.tareasDeFinca(datos.tareasFinca, soc, fin) });
    verDocumento({ titulo: 'Planilla semanal', paginas, nombrePdf: `Planilla_${fin.replace(/[^A-Za-z0-9]+/g, '_')}_${sem.desde}.pdf`, ancho: true, maxPaginas: 8,
      intro: `${soc} · ${fin} · ${D.semanaTexto(sem)}. Si un empleado hizo varias tareas el mismo día, aquí se muestra la de más horas. INC = incapacidad (0 horas); * = tiene nota al pie.` });
  }
  async function verMontos() {
    const sem = await elegirSemana(); if (!sem) return;
    toast('Calculando montos…', 2000);
    const r = await planillaMontos(sem.desde, sem.hasta);
    if (r.error) return aviso('No se pudieron calcular', r.error);
    const porSoc = {};
    r.filas.forEach((f) => (porSoc[f.sociedad] = porSoc[f.sociedad] || []).push(f));
    const sum = (a, k) => a.reduce((t, x) => t + (x[k] || 0), 0);
    const cols = [['N°', 28, 1], ['Nombre', 124], ['Finca', 92], ['Horas', 30, 0, 1], ['Extra', 28, 0, 1], ['Vac.', 22, 1], ['INC CCSS', 30, 1], ['INC INS', 28, 1], ['Ordinario', 58, 0, 1], ['Extras ₡', 52, 0, 1], ['Bruto', 58, 0, 1], ['CCSS', 50, 0, 1], ['Neto', 58, 0, 1], ['Cesantía', 50, 0, 1]]
      .map(([titulo, ancho, centro, derecha]) => ({ titulo, ancho, centro: !!centro, derecha: !!derecha }));
    const m = (v) => fmtMoney2(v);
    const dd = (v) => (v ? fmtCant(v) : '');
    const tablas = Object.keys(porSoc).sort((a, b) => a.localeCompare(b, 'es')).map((s) => {
      const a = porSoc[s].sort((x, y) => Number(x.num) - Number(y.num));
      const filas = a.map((f) => ({ celdas: [f.num, f.nombre, f.finca, fmtCant(f.horas), fmtCant(f.extras), dd(f.vacaciones), dd(f.incCCSS), dd(f.incINS), m(f.ordinario), m(f.extrasMonto), m(f.bruto), m(f.ccss), m(f.neto), m(f.cesantia)] }));
      filas.push({ negrita: true, fondo: '#DCFCE7', celdas: ['', 'TOTAL', '', fmtCant(sum(a, 'horas')), fmtCant(sum(a, 'extras')), dd(sum(a, 'vacaciones')), dd(sum(a, 'incCCSS')), dd(sum(a, 'incINS')), m(sum(a, 'ordinario')), m(sum(a, 'extrasMonto')), m(sum(a, 'bruto')), m(sum(a, 'ccss')), m(sum(a, 'neto')), m(sum(a, 'cesantia'))] });
      return { titulos: [[s, 11], [`Planilla ${D.semanaTexto(sem)} · montos`, 8.5]], columnas: cols, filas, nota: 'Extras a valor hora × 1,5 · CCSS 10,83 % · Cesantía 5,333 % · Neto = bruto − CCSS. Vac. = días de vacaciones (pagadas); INC = días de incapacidad (0 horas). Solo administración.' };
    });
    await cargarFuentes();
    verDocumento({ titulo: 'Montos de la semana', paginas: paginasTablas(tablas, 842, 595), nombrePdf: `Planilla_Montos_${sem.desde}.pdf`, ancho: true, maxPaginas: 8, intro: D.semanaTexto(sem) });
  }

  // ---------- Ciclo de vida ----------
  const api = {
    el: raiz,
    refrescar() { leer(); pintar(); cargar(); },
    reiniciar() { dia = diaHoy(); leer(); pintar(); cargar(true); }
  };
  leer();
  pintar();
  return api;
}
