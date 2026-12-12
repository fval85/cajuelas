// Avisos y pendientes: recordatorio de saldo (3:00 pm) para quien usa Boletos y panel «Pendientes» para administradores.
import { db, deviceName, cat } from './store.js';
import { normalizar, diaHoy } from './util.js';
import { puede, nombreUsuario } from './users.js';
import * as D from './planillas_data.js';
import { boletos, destinoMov, BOL_SALDO } from './data.js';
import { cuantosPendientes, pendientes } from './sync.js';

export const HORA_SALDO = 15;
const eq = (a, b) => normalizar(a) === normalizar(b);
const pasoLaHora = () => new Date().getHours() >= HORA_SALDO;
const hace = (dia, n) => { const d = new Date(); d.setDate(d.getDate() - n); return dia >= `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

/** Dispositivo propio sin saldo de hoy (después de las 3 pm), siempre que haya usado Boletos en los últimos 10 días. */
export function saldoPendienteHoy() {
  if (!puede('boletos') || puede('config') || !pasoLaHora()) return false;
  const yo = deviceName(), hoy = diaHoy();
  const mios = boletos.items().filter((m) => !m.anulado && eq(m.dispositivo, yo));
  if (!mios.some((m) => hace(m.dia, 10))) return false;
  return !mios.some((m) => m.tipo === BOL_SALDO && m.dia === hoy);
}

export const HORA_PLANILLA = 15;
/** Fincas del encargado cuya planilla de HOY todavía no se ha enviado (a partir de las 3:00 pm; usa lo último que se descargó en Planillas). */
export function planillasPendientesHoy() {
  if (!puede('planillas') || puede('config') || new Date().getHours() < HORA_PLANILLA) return [];
  const u = normalizar(nombreUsuario() || '_');
  const datos = db.get('pl_datos_' + u, null);
  if (!datos || !Array.isArray(datos.empleados) || !datos.empleados.length) return [];
  const hoy = diaHoy(), env = db.get('pl_enviados_' + u, {}) || {}, cola = pendientes();
  const out = [];
  D.sociedadesDe(datos.empleados, hoy).forEach((s) => D.fincasDe(datos.empleados, s, hoy).forEach((f) => {
    if (!D.empleadosDeFinca(datos.empleados, s, f, hoy).length) return;
    const k = D.claveDia(hoy, s, f);
    const enviada = (datos.registros || []).some((r) => r.dia === hoy && eq(r.sociedad, s) && eq(r.finca, f) && r.estado !== 'ANULADO') || !!env[k]
      || cola.some((p) => p.formato === 'planilla' && D.claveDia(p.dia, p.sociedad, p.finca) === k);
    if (!enviada) out.push(f);
  }));
  return out;
}

/** 2.36.0 · Fincas de hoy del encargado y cuántas ya envió (para «1 de 3 fincas» en el Inicio, todo el día). */
export function planillasHoy() {
  if (!puede('planillas') || puede('config')) return { total: 0, enviadas: 0 };
  const u = normalizar(nombreUsuario() || '_');
  const datos = db.get('pl_datos_' + u, null);
  if (!datos || !Array.isArray(datos.empleados) || !datos.empleados.length) return { total: 0, enviadas: 0 };
  const hoy = diaHoy(), env = db.get('pl_enviados_' + u, {}) || {}, cola = pendientes();
  let total = 0, enviadas = 0;
  D.sociedadesDe(datos.empleados, hoy).forEach((s) => D.fincasDe(datos.empleados, s, hoy).forEach((f) => {
    if (!D.empleadosDeFinca(datos.empleados, s, f, hoy).length) return;
    total++;
    const k = D.claveDia(hoy, s, f);
    if ((datos.registros || []).some((r) => r.dia === hoy && eq(r.sociedad, s) && eq(r.finca, f) && r.estado !== 'ANULADO') || !!env[k]
      || cola.some((p) => p.formato === 'planilla' && D.claveDia(p.dia, p.sociedad, p.finca) === k)) enviadas++;
  }));
  return { total, enviadas };
}

/** Fincas del encargado con días anteriores (hasta 3 atrás) sin enviar; se avisa apenas abre la app, sin esperar a las 3:00 pm. */
export function planillasAtrasadas() {
  if (!puede('planillas') || puede('config')) return [];
  const u = normalizar(nombreUsuario() || '_');
  const datos = db.get('pl_datos_' + u, null);
  if (!datos || !Array.isArray(datos.empleados) || !datos.empleados.length) return [];
  const env = db.get('pl_enviados_' + u, {}) || {}, cola = pendientes();
  return D.atrasadasDe(datos, (d, s, f) => { const k = D.claveDia(d, s, f); return !!env[k] || cola.some((p) => p.formato === 'planilla' && D.claveDia(p.dia, p.sociedad, p.finca) === k); }, diaHoy());
}

/** Para administradores: dispositivos con movimientos recientes que no han registrado el saldo de hoy (según lo último que se descargó en Boletos). */
export function saldosFaltantes() {
  if (!pasoLaHora()) return [];
  const hoy = diaHoy();
  const todos = boletos.items().concat(db.get('bol_remotos', [])).filter((m) => !m.anulado);
  const disp = new Map();
  todos.forEach((m) => { if (hace(m.dia, 10)) { const d = m.tipo === BOL_SALDO ? m.dispositivo : destinoMov(m); if (d && !disp.has(normalizar(d))) disp.set(normalizar(d), d); } });
  return [...disp.entries()].filter(([k]) => !todos.some((m) => m.tipo === BOL_SALDO && m.dia === hoy && normalizar(m.dispositivo) === k)).map(([, v]) => v).sort((a, b) => a.localeCompare(b, 'es'));
}

/** Lista de pendientes para el administrador: [{ic, texto, accion?}]. */
export function pendientesAdmin() {
  const out = [];
  const n = cuantosPendientes();
  if (n) out.push({ ic: '⏳', texto: `${n} ${n === 1 ? 'envío pendiente' : 'envíos pendientes'} de enviar al servidor`, accion: 'enviar' });
  if (document.getElementById('aviso-act')) out.push({ ic: '⬆', texto: 'Hay una versión nueva de la aplicación', accion: 'actualizar' });
  const falt = saldosFaltantes();
  if (falt.length) out.push({ ic: '🎟', texto: `Saldo de boletos sin registrar hoy: ${falt.join(', ')}` });
  if (!cat.actualizado || Date.now() - cat.actualizado > 24 * 3600000) out.push({ ic: '📚', texto: 'El catálogo lleva más de un día sin actualizarse', accion: 'catalogo' });
  return out;
}
