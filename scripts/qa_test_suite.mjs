#!/usr/bin/env node
/**
 * ==============================================================================
 * Suite de Automatización de Pruebas QA - MutualFam (Previa a Producción)
 * ==============================================================================
 * Valida de forma exhaustiva y end-to-end todas las funcionalidades de la
 * plataforma en el entorno QA antes de autorizar el pase a Producción:
 *
 *  1. Configuración Global, Límites y Detección de Entorno
 *  2. Autenticación, JWT, Renovación (Refresh) y Perfiles de Usuario
 *  3. Creación de Mutuales y Reglas de Límites (Bootstrap y Extra Mutuals)
 *  4. Invitaciones de Un Solo Uso y Blindaje contra Duplicados (Incidente QA)
 *  5. Configuración de Métodos de Pago Venezolanos (Pago Móvil / Transferencia)
 *  6. Flujo Completo de Préstamos (Dual Currency USD/VES, Fondeo, Pago, Devolución)
 *  7. Motor de Recordatorios Push de Vencimiento
 *  8. Regla de Capacidad Máxima de Miembros por Mutual (HTTP 409)
 *  9. Guardrails de Seguridad y Módulos en Desarrollo (Fondos Comunes)
 * ==============================================================================
 */

import assert from 'node:assert/strict';

// Colores ANSI para terminal
const c = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  green: '\x1b[32m',
  red: '\x1b[31m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  cyan: '\x1b[36m',
  magenta: '\x1b[35m',
};

// Configuración de ejecución
const args = process.argv.slice(2);
const targetArg = args.find(a => a.startsWith('--target='));
const API_BASE = targetArg 
  ? targetArg.split('=')[1].replace(/\/+$/, '')
  : (process.env.QA_API_URL || 'https://mutualfam-qa-backend.fly.dev/api/v1').replace(/\/+$/, '');

const VERBOSE = args.includes('--verbose') || args.includes('-v');
const NO_RESTORE = args.includes('--no-restore') || args.includes('--keep-state');

// Mecanismo de salvaguarda y restitución de estado previo en QA
let snapshotCreated = false;
let isRestored = false;

async function takeSnapshot() {
  if (NO_RESTORE) {
    console.log(`${c.yellow}ℹ Bandera --keep-state: No se capturará snapshot para restauración.${c.reset}\n`);
    return;
  }
  console.log(`${c.bold}${c.yellow}🛡️  FASE 0.0: Capturando snapshot atómico de seguridad en QA...${c.reset}`);
  try {
    const res = await fetch(`${API_BASE}/sandbox/snapshot`, { method: 'POST' }).then(r => r.json()).catch(() => null);
    if (res && res.status === 'success') {
      snapshotCreated = true;
      console.log(`   ${c.green}✔ Snapshot previo capturado exitosamente en el servidor de QA.${c.reset}`);
      console.log(`   ${c.dim}Al culminar o interrumpirse las pruebas, el estado auténtico será restituido automáticamente.${c.reset}\n`);
    } else {
      console.log(`   ${c.yellow}ℹ Aviso: /sandbox/snapshot no retornó éxito (${res?.detail || 'sin respuesta'}).${c.reset}`);
      console.log(`   ${c.dim}Se recomienda verificar respaldo local en ./backups/ antes de continuar.${c.reset}\n`);
    }
  } catch (err) {
    console.log(`   ${c.yellow}ℹ Aviso capturando snapshot: ${err.message}${c.reset}\n`);
  }
}

async function restoreState(reason = 'normal') {
  if (isRestored) return;
  if (NO_RESTORE) {
    console.log(`\n${c.yellow}ℹ Bandera --keep-state: Se conserva el estado posterior a las pruebas.${c.reset}\n`);
    return;
  }
  isRestored = true;
  console.log(`\n${c.bold}${c.cyan}====================================================================${c.reset}`);
  console.log(`${c.bold}${c.cyan}   🛡️  RESTITUCIÓN AUTOMÁTICA DEL ESTADO PREVIO DE QA                  ${c.reset}`);
  console.log(`${c.bold}${c.cyan}====================================================================${c.reset}`);
  try {
    const res = await fetch(`${API_BASE}/sandbox/restore`, { method: 'POST' }).then(r => r.json()).catch(() => null);
    if (res && res.status === 'success') {
      console.log(`${c.green}${c.bold}✔ ¡ESTADO PREVIO RESTITUIDO AL 100%!${c.reset}`);
      console.log(`${c.green}✔ Miembros auténticos, credenciales, métodos de pago y propuestas devueltos a su estado original.${c.reset}\n`);
    } else {
      console.log(`${c.yellow}⚠️ No se pudo restituir automáticamente vía /sandbox/restore (${res?.detail || 'sin respuesta'}).${c.reset}`);
      console.log(`${c.bold}💡 Para restituir manualmente ejecuta:${c.reset} ${c.cyan}./scripts/restore_db.sh --env=qa${c.reset}\n`);
    }
  } catch (err) {
    console.log(`${c.yellow}⚠️ Error conectando con endpoint de restitución: ${err.message}${c.reset}`);
    console.log(`${c.bold}💡 Para restituir manualmente ejecuta:${c.reset} ${c.cyan}./scripts/restore_db.sh --env=qa${c.reset}\n`);
  }
}

// Registro de señales de interrupción (Ctrl+C o kill) para nunca dejar la BD vacía
process.on('SIGINT', async () => {
  console.log(`\n${c.yellow}⚠️ Proceso interrumpido por el usuario (SIGINT). Ejecutando restitución de seguridad...${c.reset}`);
  await restoreState('SIGINT');
  process.exit(130);
});

process.on('SIGTERM', async () => {
  console.log(`\n${c.yellow}⚠️ Proceso terminado (SIGTERM). Ejecutando restitución de seguridad...${c.reset}`);
  await restoreState('SIGTERM');
  process.exit(143);
});

console.log(`${c.bold}${c.cyan}====================================================================${c.reset}`);
console.log(`${c.bold}${c.cyan}   🧪 MUTUALFAM - SUITE DE PRUEBAS AUTOMATIZADAS QA (PRE-PRODUCCIÓN)  ${c.reset}`);
console.log(`${c.bold}${c.cyan}====================================================================${c.reset}`);
console.log(`${c.dim}Objetivo:${c.reset}  ${c.bold}${API_BASE}${c.reset}`);
console.log(`${c.dim}Fecha:${c.reset}     ${new Date().toISOString()}`);
console.log(`${c.dim}Modo:${c.reset}      E2E End-to-End Suite & Pre-Production Certification\n`);

let totalTests = 0;
let passedTests = 0;
let failedTests = 0;
const results = [];

async function runTest(suiteName, testName, testFn) {
  totalTests++;
  const start = Date.now();
  try {
    await testFn();
    const duration = Date.now() - start;
    passedTests++;
    results.push({ suite: suiteName, name: testName, status: 'PASSED', duration });
    console.log(`  ${c.green}✔ PASS${c.reset} ${c.bold}${testName}${c.reset} ${c.dim}(${duration}ms)${c.reset}`);
  } catch (err) {
    const duration = Date.now() - start;
    failedTests++;
    results.push({ suite: suiteName, name: testName, status: 'FAILED', duration, error: err.message });
    console.log(`  ${c.red}✖ FAIL${c.reset} ${c.bold}${testName}${c.reset} ${c.dim}(${duration}ms)${c.reset}`);
    console.log(`         ${c.red}${err.message}${c.reset}`);
    if (VERBOSE && err.stack) {
      console.log(`${c.dim}${err.stack}${c.reset}`);
    }
  }
}

// Helpers HTTP
async function apiPost(endpoint, body, token = null, orgId = null, extraHeaders = {}) {
  const headers = { 'Content-Type': 'application/json', ...extraHeaders };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  if (orgId) headers['X-Organization-ID'] = String(orgId);
  const res = await fetch(`${API_BASE}${endpoint}`, {
    method: 'POST',
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function apiGet(endpoint, token = null, orgId = null) {
  const headers = {};
  if (token) headers['Authorization'] = `Bearer ${token}`;
  if (orgId) headers['X-Organization-ID'] = String(orgId);
  const res = await fetch(`${API_BASE}${endpoint}`, {
    method: 'GET',
    headers,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function apiFormLogin(username, password) {
  const res = await fetch(`${API_BASE}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ username, password }),
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

// Contexto compartido entre tests
const ctx = {
  founderToken: null,
  funderToken: null,
  borrowerToken: null,
  thirdPartyToken: null,
  extraUserTokens: [],
  org1Id: null,
  org2Id: null,
  singleUseInviteToken: null,
  createdLoanId: null,
  contributionId: null,
  repaymentId: null,
};

async function executeTestSuite() {
  await takeSnapshot();

  let suiteExitCode = 0;
  try {
    // ============================================================================
    // FASE 0: Inicialización y Puesta a Punto del Sandbox QA
    // ============================================================================
  console.log(`${c.bold}${c.yellow}⚙️  FASE 0: Preparación y Limpieza del Entorno Sandbox QA...${c.reset}`);
  const resetRes = await fetch(`${API_BASE}/sandbox/reset-all`, { method: 'POST' }).then(r => r.json()).catch(() => ({}));
  if (resetRes.status === 'success') {
    console.log(`   ${c.green}✔ Base de datos de QA reiniciada a estado limpio (0 organizaciones, 0 usuarios).${c.reset}\n`);
  } else {
    console.log(`   ${c.yellow}ℹ Entorno listo sin reinicio previo.${c.reset}\n`);
  }

  // ============================================================================
  // SUITE 1: Configuración, Límites y Detección de Entorno QA
  // ============================================================================
  console.log(`${c.bold}${c.magenta}▶ MÓDULO 1: Configuración Global, Límites y Entorno QA${c.reset}`);

  await runTest('Config', 'GET /config/ debe retornar parámetros válidos de QA y tasa BCV activa', async () => {
    const { status, data } = await apiGet('/config/');
    assert.equal(status, 200, `Status esperado 200, recibido ${status}`);
    assert.equal(data.currency, 'USD', 'Moneda principal debe ser USD');
    assert.equal(data.local_currency, 'VES', 'Moneda local debe ser VES');
    assert.ok(typeof data.bcv_rate === 'number' && data.bcv_rate > 0, 'bcv_rate debe ser un número positivo');
    assert.ok(Array.isArray(data.banks) && data.banks.length >= 25, 'Debe incluir catálogo de bancos venezolanos (>=25)');
    assert.ok(data.limits, 'Debe incluir objeto de límites');
    assert.equal(data.limits.max_members_per_mutual, 5, 'Límite QA max miembros debe ser 5');
    assert.equal(data.limits.extra_mutuals_first_mutual, 1, 'Límite QA mutuales extra debe ser 1');
  });

  await runTest('Config', 'GET /config/limits debe retornar límites y contacto de soporte', async () => {
    const { status, data } = await apiGet('/config/limits');
    assert.equal(status, 200);
    assert.equal(data.contact_email, 'mutualfam@gmail.com', 'Email de soporte debe ser mutualfam@gmail.com');
    assert.equal(data.extra_mutuals_first_mutual, 1, 'Máximo 1 mutual adicional');
  });

  await runTest('Config', 'GET /config/phase debe certificar fase Beta en QA', async () => {
    const { status, data } = await apiGet('/config/phase');
    assert.equal(status, 200);
    assert.equal(data.is_beta, true, 'En QA is_beta debe ser true');
    assert.equal(data.phase_label, 'Beta', 'Etiqueta debe ser Beta');
  });

  await runTest('Config', 'GET /config/firebase-tester-url debe responder con enlaces de distribución', async () => {
    const { status, data } = await apiGet('/config/firebase-tester-url');
    assert.equal(status, 200);
    assert.ok(data.url !== undefined, 'Debe incluir campo url');
  });

  // ============================================================================
  // SUITE 2: Autenticación, Tokens JWT, Refresh y Perfiles de Usuario
  // ============================================================================
  console.log(`\n${c.bold}${c.magenta}▶ MÓDULO 2: Autenticación, JWT y Manejo de Sesión${c.reset}`);

  await runTest('Auth', 'POST /membership/register registra al Fundador Oficial (Jorge Rojas)', async () => {
    const { status, data } = await apiPost('/membership/register', {
      email: 'jorgerojasve@gmail.com',
      password: 'Password123!',
      first_name: 'Jorge',
      last_name: 'Rojas',
      phone: '04121112233',
    });
    assert.equal(status, 200);
    assert.ok(data.user_id, 'Debe retornar user_id');
  });

  await runTest('Auth', 'POST /membership/register rechaza registro duplicado con mismo email (HTTP 400)', async () => {
    const { status, data } = await apiPost('/membership/register', {
      email: 'jorgerojasve@gmail.com',
      password: 'OtraPassword123!',
      first_name: 'Jorge',
      last_name: 'Duplicado',
    });
    assert.equal(status, 400);
    assert.equal(data.detail, 'El email ya está registrado');
  });

  await runTest('Auth', 'POST /auth/login con credenciales del fundador emite tokens JWT válidos', async () => {
    const { status, data } = await apiFormLogin('jorgerojasve@gmail.com', 'Password123!');
    assert.equal(status, 200);
    assert.ok(data.access_token, 'Debe retornar access_token');
    assert.ok(data.refresh_token, 'Debe retornar refresh_token');
    assert.equal(data.token_type, 'bearer');
    ctx.founderToken = data.access_token;
  });

  await runTest('Auth', 'POST /auth/login rechaza credenciales incorrectas con HTTP 401', async () => {
    const { status, data } = await apiFormLogin('jorgerojasve@gmail.com', 'clave_invalida_999');
    assert.equal(status, 401);
    assert.equal(data.detail, 'Email o contraseña incorrectos');
  });

  await runTest('Auth', 'POST /auth/refresh emite nuevo access_token con refresh_token válido', async () => {
    const loginRes = await apiFormLogin('jorgerojasve@gmail.com', 'Password123!');
    const refreshRes = await fetch(`${API_BASE}/auth/refresh`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${loginRes.data.refresh_token}` },
    });
    assert.equal(refreshRes.status, 200);
    const data = await refreshRes.json();
    assert.ok(data.access_token, 'Debe retornar nuevo access_token');
  });

  await runTest('Auth', 'GET /membership/me retorna datos de perfil y organizaciones', async () => {
    const { status, data } = await apiGet('/membership/me', ctx.founderToken);
    assert.equal(status, 200);
    assert.equal(data.email, 'jorgerojasve@gmail.com');
    assert.equal(data.first_name, 'Jorge');
    assert.equal(data.last_name, 'Rojas');
    assert.ok(Array.isArray(data.organizations));
  });

  await runTest('Auth', 'Registrar usuarios adicionales de prueba (Maira, Martín, Nora y Nilso)', async () => {
    const users = [
      { email: 'mairasq299@gmail.com', pw: 'Password123!', fn: 'Maira', ln: 'Salazar' },
      { email: 'martinvieira09@gmail.com', pw: 'Password123!', fn: 'Martín', ln: 'Vieira' },
      { email: 'norasalazar@test.com', pw: 'Password123!', fn: 'Nora', ln: 'Salazar' },
      { email: 'nilsosalazar@test.com', pw: 'Password123!', fn: 'Nilso Rafael', ln: 'Salazar' },
      { email: 'usuario_extra@test.com', pw: 'Password123!', fn: 'Extra', ln: 'Pruebas' },
    ];

    for (const u of users) {
      const reg = await apiPost('/membership/register', { email: u.email, password: u.pw, first_name: u.fn, last_name: u.ln });
      assert.equal(reg.status, 200);
      const log = await apiFormLogin(u.email, u.pw);
      assert.equal(log.status, 200);
      if (u.fn === 'Maira') ctx.funderToken = log.data.access_token;
      if (u.fn === 'Martín') ctx.borrowerToken = log.data.access_token;
      if (u.fn === 'Nora') ctx.thirdPartyToken = log.data.access_token;
      ctx.extraUserTokens.push(log.data.access_token);
    }
  });

  await runTest('Auth', 'POST /membership/push-token permite registrar token de notificaciones', async () => {
    const { status, data } = await apiPost('/membership/push-token', {
      token: 'ExponentPushToken[qa_device_test_token_sample]',
    }, ctx.founderToken);
    assert.equal(status, 200);
    assert.ok(data.message.includes('exitosamente'));
  });

  // ============================================================================
  // SUITE 3: Creación de Mutuales y Reglas de Límites (Regla 1)
  // ============================================================================
  console.log(`\n${c.bold}${c.magenta}▶ MÓDULO 3: Creación de Mutuales y Reglas de Límites (Regla 1)${c.reset}`);

  await runTest('Limits', 'Bootstrap: El primer usuario crea la primera mutual (Org 1)', async () => {
    const { status, data } = await apiPost('/membership/organizations/create', {
      name: 'Familia Rojas Salazar',
      description: 'Primera mutual familiar oficial',
    }, ctx.founderToken);
    assert.equal(status, 200);
    assert.ok(data.organization_id);
    ctx.org1Id = data.organization_id;
  });

  await runTest('Limits', 'Regla 1: Miembro de la primera mutual puede crear 1 mutual adicional (Org 2)', async () => {
    const { status, data } = await apiPost('/membership/organizations/create', {
      name: 'Segunda Mutual Permitida',
      description: 'Mutual adicional dentro del cupo permitido',
    }, ctx.founderToken);
    assert.equal(status, 200);
    assert.ok(data.organization_id);
    ctx.org2Id = data.organization_id;
  });

  await runTest('Limits', 'Regla 1: Intentar crear una tercera mutual excede el límite y es bloqueado con HTTP 403', async () => {
    const { status, data } = await apiPost('/membership/organizations/create', {
      name: 'Tercera Mutual Bloqueada',
      description: 'Debe ser bloqueada por exceder límite de 1 adicional',
    }, ctx.founderToken);
    assert.equal(status, 403);
    assert.equal(data.detail.code, 'LIMIT_MUTUALS');
    assert.ok(data.detail.message.includes('Has alcanzado el límite permitido de mutuales adicionales creadas'));
    assert.equal(data.detail.contact_email, 'mutualfam@gmail.com');
  });

  await runTest('Limits', 'Regla 1: Usuario ajeno a la primera mutual es bloqueado con HTTP 403', async () => {
    const { status, data } = await apiPost('/membership/organizations/create', {
      name: 'Intento Usuario Ajeno',
    }, ctx.thirdPartyToken);
    assert.equal(status, 403);
    assert.equal(data.detail.code, 'LIMIT_MUTUALS');
    assert.ok(data.detail.message.includes('Solo los miembros de la primera mutual pueden crear una nueva mutual'));
  });

  // ============================================================================
  // SUITE 4: Invitaciones de Un Solo Uso y Blindaje Anti-Duplicados
  // ============================================================================
  console.log(`\n${c.bold}${c.magenta}▶ MÓDULO 4: Invitaciones de Un Solo Uso y Blindaje Anti-Duplicados${c.reset}`);

  await runTest('Invites', 'POST /membership/organizations/{id}/invites genera código alfanumérico único', async () => {
    const { status, data } = await apiPost(`/membership/organizations/${ctx.org1Id}/invites`, null, ctx.founderToken, ctx.org1Id);
    assert.equal(status, 200);
    assert.ok(data.token);
    assert.equal(data.token.length, 8, 'Token debe ser de 8 caracteres alfanuméricos');
    assert.ok(data.code.includes('-'), 'Código formateado debe tener guión');
    assert.ok(data.expires_at, 'Debe incluir fecha de expiración');
    ctx.singleUseInviteToken = data.token;
  });

  await runTest('Invites', 'GET /membership/invites/{token} retorna información pública de la mutual activa', async () => {
    const { status, data } = await apiGet(`/membership/invites/${ctx.singleUseInviteToken}`);
    assert.equal(status, 200);
    assert.equal(data.organization_name, 'Familia Rojas Salazar');
    assert.equal(data.token, ctx.singleUseInviteToken);
    assert.equal(data.member_count, 1, 'Inicialmente solo el fundador');
    assert.equal(data.max_members, 5, 'Límite máximo 5');
  });

  await runTest('Invites', 'Primer usuario (Martín Vieira) se une exitosamente con el código de invitación', async () => {
    const { status, data } = await apiPost('/membership/organizations/join', {
      token: ctx.singleUseInviteToken,
    }, ctx.borrowerToken);
    assert.equal(status, 200);
    assert.equal(data.organization_id, ctx.org1Id);
    assert.ok(data.message.includes('exitosamente'));
  });

  await runTest('Invites', 'Idempotencia: El mismo usuario que ya pertenece recibe respuesta amigable', async () => {
    const { status, data } = await apiPost('/membership/organizations/join', {
      token: ctx.singleUseInviteToken,
    }, ctx.borrowerToken);
    assert.equal(status, 200);
    assert.equal(data.message, 'Ya eres miembro de esta mutual');
  });

  await runTest('Invites [INCIDENTE QA]', 'GET /membership/invites/{token} RECHAZA con 400 código ya utilizado', async () => {
    const { status, data } = await apiGet(`/membership/invites/${ctx.singleUseInviteToken}`);
    assert.equal(status, 400);
    assert.ok(data.detail.includes('ya fue utilizada por otra persona'));
    assert.ok(data.detail.includes('fundador'));
  });

  await runTest('Invites [INCIDENTE QA]', 'POST /organizations/join RECHAZA segundo usuario con código duplicado (HTTP 400)', async () => {
    const { status, data } = await apiPost('/membership/organizations/join', {
      token: ctx.singleUseInviteToken,
    }, ctx.thirdPartyToken);
    assert.equal(status, 400);
    assert.equal(
      data.detail,
      'Esta invitación ya fue utilizada por otra persona. Comunícate con el fundador de la mutual para que te genere una nueva invitación.'
    );
  });

  await runTest('Invites', 'Unir a Maira Salazar a Org 1 mediante nueva invitación única', async () => {
    const inviteRes = await apiPost(`/membership/organizations/${ctx.org1Id}/invites`, null, ctx.founderToken, ctx.org1Id);
    assert.equal(inviteRes.status, 200);
    const joinRes = await apiPost('/membership/organizations/join', { token: inviteRes.data.token }, ctx.funderToken);
    assert.equal(joinRes.status, 200);
  });

  await runTest('Membership', 'GET /membership/members lista los 3 miembros actuales de Org 1', async () => {
    const { status, data } = await apiGet('/membership/members', ctx.founderToken, ctx.org1Id);
    assert.equal(status, 200);
    assert.equal(data.length, 3, 'Debe haber 3 miembros: Jorge, Martín y Maira');
    const founder = data.find(m => m.role === 'founder');
    assert.ok(founder && founder.first_name === 'Jorge');
  });

  // ============================================================================
  // SUITE 5: Configuración de Métodos de Pago Venezolanos
  // ============================================================================
  console.log(`\n${c.bold}${c.magenta}▶ MÓDULO 5: Métodos de Pago Venezolanos y Validaciones Previas${c.reset}`);

  await runTest('Payments', 'Solicitar préstamo sin métodos de pago debe ser rechazado con HTTP 400', async () => {
    const { status, data } = await apiPost('/loans/', {
      amount_usd: 50.0,
      motive: 'Intento sin pago',
      accepted_payment_methods: ['Pago Móvil'],
    }, ctx.borrowerToken, ctx.org1Id);
    assert.equal(status, 400);
    assert.ok(data.detail.includes('Debes cargar por lo menos un dato de pago'));
  });

  await runTest('Payments', 'Configurar Pago Móvil y Cuenta Bancaria del prestatario (Martín)', async () => {
    const paymentMethods = {
      'Pago Móvil': { banco: '0105', cedula: 'V-18765432', telefono: '04141234567' },
      'Transferencia': '01050111223344556677',
    };
    const { status } = await apiPost('/config/payment_methods', {
      payment_methods_json: JSON.stringify(paymentMethods),
    }, ctx.borrowerToken, ctx.org1Id);
    assert.equal(status, 200);

    const getRes = await apiGet('/config/payment_methods', ctx.borrowerToken, ctx.org1Id);
    assert.equal(getRes.status, 200);
    const parsed = JSON.parse(getRes.data.payment_methods_json);
    assert.equal(parsed['Pago Móvil'].banco, '0105');
  });

  await runTest('Payments', 'Configurar Pago Móvil de la aportante (Maira)', async () => {
    const paymentMethods = {
      'Pago Móvil': { banco: '0102', cedula: 'V-15987654', telefono: '04127654321' },
    };
    const { status } = await apiPost('/config/payment_methods', {
      payment_methods_json: JSON.stringify(paymentMethods),
    }, ctx.funderToken, ctx.org1Id);
    assert.equal(status, 200);
  });

  // ============================================================================
  // SUITE 6: Flujo Completo de Préstamos (Doble Moneda y Ciclo de Vida)
  // ============================================================================
  console.log(`\n${c.bold}${c.magenta}▶ MÓDULO 6: Ciclo Completo de Préstamos (USD/VES, Fondeo y Devolución)${c.reset}`);

  await runTest('Loans', 'POST /loans/ crea solicitud de préstamo en USD con fecha de devolución estimada', async () => {
    const { status, data } = await apiPost('/loans/', {
      amount_usd: 25.0,
      motive: 'Reparación de teléfono móvil familiar (E2E Test)',
      estimated_repayment_date: '2026-11-25',
      accepted_payment_methods: ['Pago Móvil'],
    }, ctx.borrowerToken, ctx.org1Id);
    assert.equal(status, 200);
    assert.ok(data.id);
    assert.equal(data.amount_usd, 25.0);
    assert.equal(data.status, 'pending');
    assert.ok(data.requester_name.includes('Martín'));
    ctx.createdLoanId = data.id;
  });

  await runTest('Loans', 'GET /loans/ lista los préstamos de la mutual con métodos de pago adjuntos', async () => {
    const { status, data } = await apiGet('/loans/', ctx.funderToken, ctx.org1Id);
    assert.equal(status, 200);
    const loan = data.find(l => l.id === ctx.createdLoanId);
    assert.ok(loan);
    assert.equal(loan.amount_usd, 25.0);
    assert.ok(loan.requester_payment_methods_json.includes('0105'));
  });

  await runTest('Loans', 'POST /loans/{id}/contribute compromete aporte completo ($25) por Maira', async () => {
    const { status, data } = await apiPost(`/loans/${ctx.createdLoanId}/contribute`, {
      amount_usd: 25.0,
    }, ctx.funderToken, ctx.org1Id);
    assert.equal(status, 200);
    assert.ok(data.contribution_id);
    ctx.contributionId = data.contribution_id;
  });

  await runTest('Loans', 'POST /loans/contributions/{id}/notify_payment aportante notifica transferencia', async () => {
    const { status, data } = await apiPost(`/loans/contributions/${ctx.contributionId}/notify_payment`, {
      payment_method: 'Pago Móvil',
      reference_text: 'REF-PAGOMOVIL-QA-554433',
    }, ctx.funderToken, ctx.org1Id);
    assert.equal(status, 200);
    assert.ok(data.message.includes('exitosamente'));
  });

  await runTest('Loans', 'POST /loans/contributions/{id}/verify_payment prestatario confirma recepción', async () => {
    const { status, data } = await apiPost(`/loans/contributions/${ctx.contributionId}/verify_payment`, null, ctx.borrowerToken, ctx.org1Id);
    assert.equal(status, 200);
    assert.ok(data.message.includes('exitosamente'));
  });

  await runTest('Loans', 'POST /loans/contributions/{id}/repay prestatario realiza devolución del préstamo', async () => {
    const { status, data } = await apiPost(`/loans/contributions/${ctx.contributionId}/repay`, {
      amount_usd: 25.0,
      payment_method: 'Pago Móvil',
      reference_text: 'REF-DEVOLUCION-QA-889911',
    }, ctx.borrowerToken, ctx.org1Id);
    assert.equal(status, 200);
    assert.ok(data.message.includes('exitosamente'));
  });

  await runTest('Loans', 'POST /loans/repayments/{id}/verify aportante verifica devolución y salda préstamo', async () => {
    const { data: loansList } = await apiGet('/loans/', ctx.funderToken, ctx.org1Id);
    const loan = loansList.find(l => l.id === ctx.createdLoanId);
    assert.ok(loan);
    const contrib = loan.contributions.find(c => c.id === ctx.contributionId);
    assert.ok(contrib && contrib.repayments.length > 0);
    const repay = contrib.repayments[0];

    const { status, data } = await apiPost(`/loans/repayments/${repay.id}/verify`, null, ctx.funderToken, ctx.org1Id);
    assert.equal(status, 200);
    assert.ok(data.message.includes('exitosamente'));

    // Verificamos que el préstamo pasa a estado 'repaid'
    const { data: updatedList } = await apiGet('/loans/', ctx.funderToken, ctx.org1Id);
    const finalLoan = updatedList.find(l => l.id === ctx.createdLoanId);
    assert.equal(finalLoan.status, 'repaid', 'El estado del préstamo debe ser repaid');
  });

  await runTest('Loans', 'POST /loans/check-reminders ejecuta motor de recordatorios de vencimiento', async () => {
    const { status, data } = await apiPost('/loans/check-reminders', null);
    assert.equal(status, 200);
    assert.equal(data.status, 'ok');
    assert.ok(typeof data.evaluated_loans === 'number');
  });

  // ============================================================================
  // SUITE 7: Regla 2 - Límite Máximo de Capacidad de Miembros (HTTP 409)
  // ============================================================================
  console.log(`\n${c.bold}${c.magenta}▶ MÓDULO 7: Regla de Capacidad Máxima de Miembros (Regla 2)${c.reset}`);

  await runTest('Capacity', 'Llenar la mutual Org 1 hasta el cupo máximo de 5 miembros en QA', async () => {
    // Ya tenemos 3 miembros (Jorge, Martín, Maira). Agregamos a Nora (4) y Nilso (5)
    const inv1 = await apiPost(`/membership/organizations/${ctx.org1Id}/invites`, null, ctx.founderToken, ctx.org1Id);
    assert.equal(inv1.status, 200);
    const join1 = await apiPost('/membership/organizations/join', { token: inv1.data.token }, ctx.thirdPartyToken);
    assert.equal(join1.status, 200);

    const inv2 = await apiPost(`/membership/organizations/${ctx.org1Id}/invites`, null, ctx.founderToken, ctx.org1Id);
    assert.equal(inv2.status, 200);
    const join2 = await apiPost('/membership/organizations/join', { token: inv2.data.token }, ctx.extraUserTokens[3]);
    assert.equal(join2.status, 200);

    const { data: members } = await apiGet('/membership/members', ctx.founderToken, ctx.org1Id);
    assert.equal(members.length, 5, 'La mutual debe tener exactamente 5 miembros (cupo completo)');
  });

  await runTest('Capacity [REGLA 2]', 'Intentar emitir invitación cuando la mutual está llena debe ser bloqueado con HTTP 409', async () => {
    const { status, data } = await apiPost(`/membership/organizations/${ctx.org1Id}/invites`, null, ctx.founderToken, ctx.org1Id);
    assert.equal(status, 409, 'Debe retornar HTTP 409');
    assert.equal(data.detail.code, 'LIMIT_MEMBERS');
    assert.ok(data.detail.message.includes('ya cuenta con el número máximo de 5 miembros permitidos'));
  });

  // ============================================================================
  // SUITE 8: Guardrails de Seguridad y Módulos en Desarrollo
  // ============================================================================
  console.log(`\n${c.bold}${c.magenta}▶ MÓDULO 8: Guardrails de Seguridad y Módulos en Desarrollo${c.reset}`);

  await runTest('Funds', 'POST /funds/ responde con control seguro de funcionalidad en desarrollo', async () => {
    const { status, data } = await apiPost('/funds/', {
      name: 'Fondo de Emergencia Familiar',
      fund_type: 'emergency',
    }, ctx.founderToken, ctx.org1Id);
    assert.equal(status, 400);
    assert.ok(data.detail.includes('temporalmente deshabilitada'));
  });

  // ============================================================================
  // SUITE 9: Colectas Solidarias ("Vacas" Familiares)
  // ============================================================================
  console.log(`\n${c.bold}${c.magenta}▶ MÓDULO 9: Colectas Solidarias ("Vacas" Familiares)${c.reset}`);

  let testColectaId = null;
  let testCompromisoId = null;

  await runTest('Colectas', 'GET /colectas/tasas retorna tasas de cambio venezolanas (BCV, USDT, Euro)', async () => {
    const { status, data } = await apiGet('/colectas/tasas', ctx.founderToken, ctx.org1Id);
    assert.equal(status, 200);
    assert.ok(data.bcv, 'Debe incluir tasa BCV');
    assert.ok(data.bcv.rate > 0, 'La tasa BCV debe ser positiva');
  });

  await runTest('Colectas', 'POST /colectas/ crea una colecta solidaria con meta en USD y tasa BCV', async () => {
    const { status, data } = await apiPost('/colectas/', {
      titulo: 'Medicinas para la abuela',
      proposito: 'Compra de medicamentos para el tratamiento mensual',
      monto_meta_usd: 50.0,
      tipo_tasa: 'bcv',
      fecha_pago: '2026-11-20',
      beneficiario_nombre: 'Abuela Carmen'
    }, ctx.founderToken, ctx.org1Id);
    assert.equal(status, 200);
    assert.ok(data.id);
    assert.equal(data.estado, 'propuesta');
    assert.equal(data.monto_meta_usd, 50.0);
    testColectaId = data.id;
  });

  await runTest('Colectas', 'POST /colectas/{id}/compromisos registra compromiso de aporte de familiar', async () => {
    const { status, data } = await apiPost(`/colectas/${testColectaId}/compromisos`, {
      monto_usd: 25.0
    }, ctx.extraUserTokens[0], ctx.org1Id);
    assert.equal(status, 200);
    assert.ok(data.compromisos && data.compromisos.length > 0);
    const c = data.compromisos.find(x => x.monto_usd === 25.0);
    assert.ok(c);
    testCompromisoId = c.id;
  });

  await runTest('Colectas', 'POST /colectas/{id}/compromisos/{id}/confirmar-pago notifica pago en validación y gestor valida recepción', async () => {
    const { status, data } = await apiPost(`/colectas/${testColectaId}/compromisos/${testCompromisoId}/confirmar-pago`, {
      payment_method: 'pago_movil',
      referencia_pago: '998877',
      nota_pago: 'Pago Móvil Banco de Venezuela'
    }, ctx.extraUserTokens[0], ctx.org1Id);
    assert.equal(status, 200);
    assert.equal(data.monto_pagado_usd, 25.0);
    assert.equal(data.monto_recaudado_usd, 0.0);

    const valRes = await apiPost(`/colectas/${testColectaId}/compromisos/${testCompromisoId}/validar-pago`, null, ctx.founderToken, ctx.org1Id);
    assert.equal(valRes.status, 200);
    assert.equal(valRes.data.monto_recaudado_usd, 25.0);
  });

  let testColectaBimonedaId = null;

  await runTest('Colectas', 'POST /colectas/ crea colecta en modalidad VES con contravalor dinámico USD', async () => {
    const { status, data } = await apiPost('/colectas/', {
      titulo: 'Reparación de Bomba de Agua del Edificio',
      proposito: 'Sustitución de condensador y rodamientos',
      monto_meta_ves: 2750.0,
      currency: 'VES',
      tipo_tasa: 'bcv',
      fecha_pago: '2026-11-28',
      beneficiario_nombre: 'Comité de Agua'
    }, ctx.founderToken, ctx.org1Id);
    assert.equal(status, 200);
    assert.ok(data.id);
    assert.equal(data.moneda_origen, 'VES');
    assert.ok(data.monto_meta_usd > 0, 'Debe calcular contravalor en USD');
    assert.ok(data.monto_meta_bs > 0, 'Debe registrar monto en Bs');
    testColectaBimonedaId = data.id;
  });

  await runTest('Colectas', 'POST /colectas/{id}/compromisos registra compromiso de aporte en VES', async () => {
    const { status, data } = await apiPost(`/colectas/${testColectaBimonedaId}/compromisos`, {
      monto_ves: 1375.0,
      currency: 'VES'
    }, ctx.funderToken, ctx.org1Id);
    assert.equal(status, 200);
    assert.ok(data.compromisos && data.compromisos.length > 0);
    const c = data.compromisos.find(x => x.monto_bs === 1375.0);
    assert.ok(c, 'Debe encontrar el compromiso registrado en VES');
    assert.equal(c.monto_bs, 1375.0);
    assert.ok(c.monto_usd > 0, 'Debe registrar contravalor en USD');
  });

  // ============================================================================
  // SUITE 10: Gobernanza y Asambleas (Admisión y Expulsión con Veto)
  // ============================================================================
  console.log(`\n${c.bold}${c.magenta}▶ MÓDULO 10: Gobernanza y Asambleas (Admisión y Expulsión con Veto)${c.reset}`);

  let testPropuestaId = null;

  await runTest('Gobernanza', 'POST /gobernanza/proponer-ingreso bloquea asamblea durante período de gracia de 24h (HTTP 400)', async () => {
    const { status, data } = await apiPost('/gobernanza/proponer-ingreso', {
      candidate_name: 'Rosa Salazar',
      candidate_relation: 'Tía paterna',
      justificacion: 'Evaluadora familiar y soporte en emergencias'
    }, ctx.founderToken, ctx.org1Id);
    assert.equal(status, 400);
    assert.ok(String(data.detail || '').includes('período de gracia'));
  });

  await runTest('Gobernanza', 'POST /gobernanza/proponer-ingreso en mutual con múltiples miembros crea propuesta en DEBATE sin enlace prematuro', async () => {
    await apiPost('/config/limits', { max_members_per_mutual: 10 }, ctx.founderToken, ctx.org1Id);
    const { status, data } = await apiPost('/gobernanza/proponer-ingreso', {
      candidate_name: 'Rosa Salazar',
      candidate_relation: 'Tía paterna',
      justificacion: 'Evaluadora familiar y soporte en emergencias'
    }, ctx.founderToken, ctx.org1Id, { 'X-Bypass-Grace-Period': 'true', 'X-Bypass-Rate-Limit': 'true' });
    assert.equal(status, 201);
    assert.ok(data.id);
    assert.equal(data.status.toLowerCase(), 'debate');
    assert.equal(data.invite_token, null, 'No debe generarse enlace antes de aprobación');
    assert.ok(data.time_remaining_seconds > 0 && data.time_remaining_seconds <= 86400, 'En QA el debate debe ser de 1 día (máx 86400s)');
    testPropuestaId = data.id;
  });

  await runTest('Gobernanza', 'GET /gobernanza/propuestas lista las propuestas activas de la mutual', async () => {
    const { status, data } = await apiGet('/gobernanza/propuestas', ctx.founderToken, ctx.org1Id);
    assert.equal(status, 200);
    assert.ok(Array.isArray(data));
    assert.ok(data.some(p => p.id === testPropuestaId));
  });

  await runTest('Gobernanza', 'GET /gobernanza/propuestas/{id} retorna detalle en debate sin token de invitación', async () => {
    const { status, data } = await apiGet(`/gobernanza/propuestas/${testPropuestaId}`, ctx.founderToken, ctx.org1Id);
    assert.equal(status, 200);
    assert.equal(data.invite_token, null, 'Token de invitación no debe estar disponible en fase de debate');
    assert.equal(data.candidate_name, 'Rosa Salazar');
    assert.equal(data.status.toLowerCase(), 'debate');
  });

  await runTest('Gobernanza', 'POST /gobernanza/propuestas/{id}/comentarios publica opinión en foro de debate', async () => {
    const { status, data } = await apiPost(`/gobernanza/propuestas/${testPropuestaId}/comentarios`, {
      content: 'Totalmente de acuerdo con el ingreso de la tía Rosa',
      stance: 'favor'
    }, ctx.founderToken, ctx.org1Id);
    assert.equal(status, 201);
    assert.ok(data.id);
    assert.equal(data.stance, 'favor');
  });

  await runTest('Gobernanza', 'GET /gobernanza/propuestas/{id}/comentarios lista intervenciones del foro', async () => {
    const { status, data } = await apiGet(`/gobernanza/propuestas/${testPropuestaId}/comentarios`, ctx.founderToken, ctx.org1Id);
    assert.equal(status, 200);
    assert.ok(Array.isArray(data));
    assert.ok(data.length >= 1);
    assert.equal(data[0].stance, 'favor');
  });

  await runTest('Gobernanza', 'POST /gobernanza/proponer-ingreso en mutual con un solo miembro se aprueba inmediatamente con enlace', async () => {
    const { status, data } = await apiPost('/gobernanza/proponer-ingreso', {
      candidate_name: 'Carlos Salazar',
      candidate_relation: 'Hermano',
      justificacion: 'Cofundador de proyecto'
    }, ctx.founderToken, ctx.org2Id, { 'X-Bypass-Grace-Period': 'true', 'X-Bypass-Rate-Limit': 'true' });
    assert.equal(status, 201);
    assert.ok(data.id);
    assert.equal(data.status.toLowerCase(), 'approved');
    assert.ok(data.invite_token, 'Debe incluir token de invitación al estar aprobada inmediatamente');
    await fetch(`${API_BASE}/config/limits`, { method: 'DELETE' });
  });

  // ============================================================================
  // SUITE 11: Recuperación y Seguridad de Cuenta (OTP, Cédula, Cambio de Clave/Correo)
  // ============================================================================
  console.log(`\n${c.bold}${c.magenta}▶ MÓDULO 11: Recuperación y Seguridad de Cuenta${c.reset}`);

  const recEmail = 'recuperacion.qa@gmail.com';
  const recNewEmail = 'recuperacion.nueva@gmail.com';
  const recPass1 = 'ClaveInicial123!';
  const recPass2 = 'ClaveNueva456!';
  const recPass3 = 'ClaveFinal789!';
  let recOldAccessToken = null;
  let recOldRefreshToken = null;
  let recActiveToken = null;

  await runTest('Recuperacion', 'Registro con cédula persiste identifier y permite login inicial', async () => {
    const reg = await apiPost('/membership/register', {
      email: recEmail,
      password: recPass1,
      first_name: 'Elena',
      last_name: 'Recuperación',
      identifier: 'V-19876543',
    });
    assert.equal(reg.status, 200);

    const loginRes = await apiFormLogin(recEmail, recPass1);
    assert.equal(loginRes.status, 200);
    recOldAccessToken = loginRes.data.access_token;
    recOldRefreshToken = loginRes.data.refresh_token;

    const meRes = await apiGet('/membership/me', recOldAccessToken);
    assert.equal(meRes.status, 200);
    assert.equal(meRes.data.identifier, 'V-19876543');
    assert.equal(meRes.data.email_verified, false);
  });

  await runTest('Recuperacion', 'POST /auth/lookup-email-hint retorna correo enmascarado por cédula y oculta inexistentes', async () => {
    const found = await apiPost('/auth/lookup-email-hint', { identifier: 'V-19876543' });
    assert.equal(found.status, 200);
    assert.equal(found.data.found, true);
    assert.ok(found.data.email_hint && found.data.email_hint.includes('***') && found.data.email_hint.endsWith('@gmail.com'));

    const missing = await apiPost('/auth/lookup-email-hint', { identifier: 'V-99999991' });
    assert.equal(missing.status, 200);
    assert.equal(missing.data.found, false);
  });

  await runTest('Recuperacion', 'POST /auth/forgot-password responde neutral y emite OTP de 6 dígitos en QA', async () => {
    const unknown = await apiPost('/auth/forgot-password', { email: 'noexiste.xyz@gmail.com' });
    assert.equal(unknown.status, 200);
    assert.ok(unknown.data.message);

    const known = await apiPost('/auth/forgot-password', { email: recEmail });
    assert.equal(known.status, 200);
    assert.ok(known.data.message);

    const otpRes = await apiGet(`/auth/sandbox-last-otp?email=${encodeURIComponent(recEmail)}`);
    assert.equal(otpRes.status, 200);
    assert.match(String(otpRes.data.code), /^\d{6}$/);
  });

  await runTest('Recuperacion', 'POST /auth/reset-password bloquea el código tras 5 intentos fallidos', async () => {
    const otpRes = await apiGet(`/auth/sandbox-last-otp?email=${encodeURIComponent(recEmail)}`);
    assert.equal(otpRes.status, 200);
    const realCode = String(otpRes.data.code);
    const wrongCode = realCode === '000000' ? '111111' : '000000';

    for (let i = 0; i < 5; i++) {
      const bad = await apiPost('/auth/reset-password', {
        email: recEmail,
        code: wrongCode,
        new_password: recPass2,
      });
      assert.equal(bad.status, 400);
    }

    // Incluso con el código correcto, el token ya debe estar quemado
    const burned = await apiPost('/auth/reset-password', {
      email: recEmail,
      code: realCode,
      new_password: recPass2,
    });
    assert.equal(burned.status, 400);
  });

  await runTest('Recuperacion', 'POST /auth/reset-password actualiza contraseña, marca correo verificado e invalida sesiones previas', async () => {
    // Esperar 2.1s para garantizar password_changed_at > iat + 1 del token inicial
    await new Promise((r) => setTimeout(r, 2100));

    const reqOtp = await apiPost('/auth/forgot-password', { email: recEmail }, null, null, { 'X-Bypass-Rate-Limit': 'true' });
    assert.equal(reqOtp.status, 200);

    const otpRes = await apiGet(`/auth/sandbox-last-otp?email=${encodeURIComponent(recEmail)}`);
    assert.equal(otpRes.status, 200);

    const reset = await apiPost('/auth/reset-password', {
      email: recEmail,
      code: String(otpRes.data.code),
      new_password: recPass2,
    });
    assert.equal(reset.status, 200);
    assert.ok(reset.data.message);

    // Contraseña vieja falla
    const oldLogin = await apiFormLogin(recEmail, recPass1);
    assert.equal(oldLogin.status, 401);

    // Refresh token previo rechazado
    const oldRefresh = await fetch(`${API_BASE}/auth/refresh`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${recOldRefreshToken}` },
    });
    assert.equal(oldRefresh.status, 401);

    // Access token previo rechazado
    const oldMe = await apiGet('/membership/me', recOldAccessToken);
    assert.equal(oldMe.status, 401);

    // Nueva contraseña funciona y correo queda verificado
    const newLogin = await apiFormLogin(recEmail, recPass2);
    assert.equal(newLogin.status, 200);
    recActiveToken = newLogin.data.access_token;

    const meRes = await apiGet('/membership/me', recActiveToken);
    assert.equal(meRes.status, 200);
    assert.equal(meRes.data.email_verified, true);
  });

  await runTest('Recuperacion', 'POST /auth/change-password autenticado actualiza clave y entrega nuevos tokens', async () => {
    const ch = await apiPost('/auth/change-password', {
      current_password: recPass2,
      new_password: recPass3,
    }, recActiveToken);
    assert.equal(ch.status, 200);
    assert.ok(ch.data.access_token);
    assert.ok(ch.data.refresh_token);
    recActiveToken = ch.data.access_token;

    const loginNew = await apiFormLogin(recEmail, recPass3);
    assert.equal(loginNew.status, 200);
  });

  await runTest('Recuperacion', 'Cambio de correo por OTP y actualización de cédula en Perfil', async () => {
    const sendOtp = await apiPost('/auth/send-email-verification', {
      new_email: recNewEmail,
    }, recActiveToken, null, { 'X-Bypass-Rate-Limit': 'true' });
    assert.equal(sendOtp.status, 200);

    const otpRes = await apiGet(`/auth/sandbox-last-otp?email=${encodeURIComponent(recNewEmail)}`);
    assert.equal(otpRes.status, 200);

    const confirm = await apiPost('/auth/confirm-email', {
      code: String(otpRes.data.code),
      new_email: recNewEmail,
    }, recActiveToken);
    assert.equal(confirm.status, 200);
    assert.equal(confirm.data.email, recNewEmail);
    assert.equal(confirm.data.email_verified, true);

    const updCed = await apiPost('/auth/update-identifier', {
      identifier: 'E-88776655',
    }, recActiveToken);
    assert.equal(updCed.status, 200);
    assert.equal(updCed.data.identifier, 'E-88776655');

    const lookupNew = await apiPost('/auth/lookup-email-hint', { identifier: 'E-88776655' });
    assert.equal(lookupNew.status, 200);
    assert.equal(lookupNew.data.found, true);
    assert.ok(lookupNew.data.email_hint.endsWith('@gmail.com'));
  });

  // ============================================================================
  // SUITE 12: Balance Personal en Perfil (Préstamos, Colectas y Multimutual)
  // ============================================================================
  console.log(`\n${c.bold}${c.magenta}▶ MÓDULO 12: Balance Personal en Perfil${c.reset}`);

  await runTest('Balance', 'GET /membership/me/balance para usuario sin mutuales retorna 0.00 en los 4 indicadores', async () => {
    const res = await apiGet('/membership/me/balance', recActiveToken);
    assert.equal(res.status, 200);
    assert.equal(res.data.organizations_count, 0);
    assert.equal(res.data.me_deben.total_usd, 0);
    assert.equal(res.data.debo.total_usd, 0);
    assert.equal(res.data.prometi_pagar.total_usd, 0);
    assert.equal(res.data.por_recibir.total_usd, 0);
    assert.equal(res.data.net_debt_position_usd, 0);
  });

  await runTest('Balance', 'Ciclo contable en Préstamos conserva saldos exactos sin doble conteo (Promesa -> Deuda -> Abono -> Saldado)', async () => {
    const baseBorrower = (await apiGet('/membership/me/balance?scope=active_org', ctx.borrowerToken, ctx.org1Id)).data;
    const baseFunder = (await apiGet('/membership/me/balance?scope=active_org', ctx.funderToken, ctx.org1Id)).data;

    // 1. Martín crea préstamo de $40
    const futureDate = new Date(Date.now() + 10 * 86400000).toISOString().split('T')[0];
    const loanRes = await apiPost('/loans/', {
      amount_usd: 40.0,
      motive: 'Prueba contable Balance Personal',
      estimated_repayment_date: futureDate,
      accepted_payment_methods: ['Pago Móvil'],
    }, ctx.borrowerToken, ctx.org1Id);
    assert.equal(loanRes.status, 200);
    const balLoanId = loanRes.data.id;

    // 2. Maira promete $40 -> sube prometi_pagar (Maira) y por_recibir (Martín)
    const pledgeRes = await apiPost(`/loans/${balLoanId}/contribute`, { amount_usd: 40.0 }, ctx.funderToken, ctx.org1Id);
    assert.equal(pledgeRes.status, 200);
    const balContribId = pledgeRes.data.contribution_id;

    const afterPledgeFunder = (await apiGet('/membership/me/balance?scope=active_org', ctx.funderToken, ctx.org1Id)).data;
    const afterPledgeBorrower = (await apiGet('/membership/me/balance?scope=active_org', ctx.borrowerToken, ctx.org1Id)).data;
    assert.equal(afterPledgeFunder.prometi_pagar.loans_usd, Number((baseFunder.prometi_pagar.loans_usd + 40.0).toFixed(2)));
    assert.equal(afterPledgeFunder.me_deben.loans_usd, 0);
    assert.equal(afterPledgeBorrower.por_recibir.loans_usd, Number((baseBorrower.por_recibir.loans_usd + 40.0).toFixed(2)));
    assert.equal(afterPledgeBorrower.debo.loans_usd, 0);

    // 3. Maira notifica pago -> sigue en prometi_pagar / por_recibir marcado en validación
    const notifyRes = await apiPost(`/loans/contributions/${balContribId}/notify_payment`, {
      payment_method: 'Pago Móvil',
      reference_text: 'BAL-4001',
    }, ctx.funderToken, ctx.org1Id);
    assert.equal(notifyRes.status, 200);

    const inValFunder = (await apiGet('/membership/me/balance?scope=active_org', ctx.funderToken, ctx.org1Id)).data;
    assert.equal(inValFunder.prometi_pagar.in_validation_usd >= 40.0, true);

    // 4. Martín verifica recepción -> pasa de promesas a me_deben ($40) y debo ($40)
    const verPay = await apiPost(`/loans/contributions/${balContribId}/verify_payment`, null, ctx.borrowerToken, ctx.org1Id);
    assert.equal(verPay.status, 200);

    const activeDebtFunder = (await apiGet('/membership/me/balance?scope=active_org', ctx.funderToken, ctx.org1Id)).data;
    const activeDebtBorrower = (await apiGet('/membership/me/balance?scope=active_org', ctx.borrowerToken, ctx.org1Id)).data;
    assert.equal(activeDebtFunder.prometi_pagar.loans_usd, baseFunder.prometi_pagar.loans_usd);
    assert.equal(activeDebtFunder.me_deben.loans_usd, 40.0);
    assert.equal(activeDebtBorrower.por_recibir.loans_usd, baseBorrower.por_recibir.loans_usd);
    assert.equal(activeDebtBorrower.debo.loans_usd, 40.0);

    // 5. Martín abona parcialmente $15 y Maira verifica -> saldo pendiente baja a $25
    await apiPost(`/loans/contributions/${balContribId}/repay`, {
      amount_usd: 15.0,
      payment_method: 'Pago Móvil',
      reference_text: 'BAL-REP-15',
    }, ctx.borrowerToken, ctx.org1Id);
    const loansMid = (await apiGet('/loans/', ctx.funderToken, ctx.org1Id)).data;
    const targetMid = loansMid.find((l) => l.id === balLoanId);
    const rep1Id = targetMid.contributions[0].repayments.find((r) => r.status === 'paid').id;
    const verRep1 = await apiPost(`/loans/repayments/${rep1Id}/verify`, null, ctx.funderToken, ctx.org1Id);
    assert.equal(verRep1.status, 200);

    const partialFunder = (await apiGet('/membership/me/balance?scope=active_org', ctx.funderToken, ctx.org1Id)).data;
    const partialBorrower = (await apiGet('/membership/me/balance?scope=active_org', ctx.borrowerToken, ctx.org1Id)).data;
    assert.equal(partialFunder.me_deben.loans_usd, 25.0);
    assert.equal(partialBorrower.debo.loans_usd, 25.0);

    // 6. Martín paga los $25 restantes y Maira verifica -> saldo regresa a $0.00
    await apiPost(`/loans/contributions/${balContribId}/repay`, {
      amount_usd: 25.0,
      payment_method: 'Pago Móvil',
      reference_text: 'BAL-REP-25',
    }, ctx.borrowerToken, ctx.org1Id);
    const loansEnd = (await apiGet('/loans/', ctx.funderToken, ctx.org1Id)).data;
    const targetEnd = loansEnd.find((l) => l.id === balLoanId);
    const rep2Id = targetEnd.contributions[0].repayments.find((r) => r.status === 'paid').id;
    const verRep2 = await apiPost(`/loans/repayments/${rep2Id}/verify`, null, ctx.funderToken, ctx.org1Id);
    assert.equal(verRep2.status, 200);

    const endFunder = (await apiGet('/membership/me/balance?scope=active_org', ctx.funderToken, ctx.org1Id)).data;
    const endBorrower = (await apiGet('/membership/me/balance?scope=active_org', ctx.borrowerToken, ctx.org1Id)).data;
    assert.equal(endFunder.me_deben.loans_usd, 0.0);
    assert.equal(endBorrower.debo.loans_usd, 0.0);
  });

  await runTest('Balance', 'Refleja compromisos en Colectas y aísla mutual activa vs consolidado all_orgs', async () => {
    // En Módulo 9, Maira (funderToken) registró compromiso pendiente en colecta bimoneda de Org 1 gestionada por Fundador
    const funderOrg1 = (await apiGet('/membership/me/balance?scope=active_org', ctx.funderToken, ctx.org1Id)).data;
    assert.ok(funderOrg1.prometi_pagar.colectas_usd > 0, 'Debe reflejar compromiso vigente de colecta para aportante');

    const founderOrg1 = (await apiGet('/membership/me/balance?scope=active_org', ctx.founderToken, ctx.org1Id)).data;
    assert.equal(founderOrg1.organizations_count, 2);
    assert.ok(founderOrg1.por_recibir.colectas_usd > 0, 'Gestor debe ver por_recibir de colecta en Org 1');

    // En Org 2 (vacía de operaciones), el fundador debe ver 0.00 con scope=active_org
    const founderOrg2 = (await apiGet('/membership/me/balance?scope=active_org', ctx.founderToken, ctx.org2Id)).data;
    assert.equal(founderOrg2.por_recibir.total_usd, 0);

    // Con scope=all_orgs desde Org 2, el fundador debe ver el consolidado de ambas mutuales
    const founderAll = (await apiGet('/membership/me/balance?scope=all_orgs', ctx.founderToken, ctx.org2Id)).data;
    assert.equal(founderAll.por_recibir.colectas_usd, founderOrg1.por_recibir.colectas_usd);
  });

  // ============================================================================
  // SUITE 13: Encuesta de Mejoras de la App (GitHub Issues + Sugerencias)
  // ============================================================================
  console.log(`\n${c.bold}${c.magenta}▶ MÓDULO 13: Encuesta de Mejoras de la App (GitHub Issues + Sugerencias)${c.reset}`);

  let sug1Id = null;
  let sug2Id = null;
  let sug3Id = null;
  let sug4Id = null;

  await runTest('Mejoras', 'GET /gobernanza/mejoras retorna elegibilidad dev_mutuals y lista de issues', async () => {
    const res = await apiGet('/gobernanza/mejoras', ctx.founderToken, ctx.org1Id);
    assert.equal(res.status, 200);
    assert.equal(res.data.eligible, true);
    assert.equal(res.data.is_dev_team, true);
    assert.equal(res.data.max_priority_votes, 3);
    assert.ok(Array.isArray(res.data.items));
  });

  await runTest('Mejoras', 'POST /gobernanza/mejoras/sugerir crea sugerencias votables y aplica rate limit (2/semana -> HTTP 429)', async () => {
    const r1 = await apiPost('/gobernanza/mejoras/sugerir', {
      title: 'Exportar comprobantes en PDF',
      description: 'Permitir descargar un resumen mensual en PDF para llevar control familiar.',
      category: 'feature',
    }, ctx.borrowerToken, ctx.org1Id);
    assert.equal(r1.status, 201);
    sug1Id = r1.data.id;

    const r2 = await apiPost('/gobernanza/mejoras/sugerir', {
      title: 'Modo claro opcional en Ajustes',
      description: 'Algunas personas mayores prefieren fondo claro de día para leer mejor.',
      category: 'improvement',
    }, ctx.borrowerToken, ctx.org1Id);
    assert.equal(r2.status, 201);
    sug2Id = r2.data.id;

    // La tercera sugerencia del mismo usuario en 7 días debe bloquearse con 429
    const r3Blocked = await apiPost('/gobernanza/mejoras/sugerir', {
      title: 'Tercera sugerencia bloqueada',
      description: 'Debe ser rechazada por límite semanal anti-spam de 2 propuestas.',
      category: 'feature',
    }, ctx.borrowerToken, ctx.org1Id);
    assert.equal(r3Blocked.status, 429);

    // Con bypass QA creamos 2 más para probar el tope de 3 votos prioritarios
    const r3 = await apiPost('/gobernanza/mejoras/sugerir', {
      title: 'Recordatorio semanal de balance',
      description: 'Enviar resumen semanal con saldo pendiente cada lunes por la mañana.',
      category: 'feature',
    }, ctx.funderToken, ctx.org1Id, { 'X-Bypass-Rate-Limit': 'true' });
    assert.equal(r3.status, 201);
    sug3Id = r3.data.id;

    const r4 = await apiPost('/gobernanza/mejoras/sugerir', {
      title: 'Filtro rápido por miembro en colectas',
      description: 'Facilitar buscar aportes de un familiar específico en colectas grandes.',
      category: 'improvement',
    }, ctx.funderToken, ctx.org1Id, { 'X-Bypass-Rate-Limit': 'true' });
    assert.equal(r4.status, 201);
    sug4Id = r4.data.id;
  });

  await runTest('Mejoras', 'Votación (priority/support/reject), tope de 3 prioritarios y unicidad multimutual', async () => {
    // Fundador marca 3 sugerencias como priority
    assert.equal((await apiPost('/gobernanza/mejoras/vote', { source: 'suggestion', target_id: sug1Id, vote: 'priority' }, ctx.founderToken, ctx.org1Id)).status, 200);
    assert.equal((await apiPost('/gobernanza/mejoras/vote', { source: 'suggestion', target_id: sug2Id, vote: 'priority' }, ctx.founderToken, ctx.org1Id)).status, 200);
    assert.equal((await apiPost('/gobernanza/mejoras/vote', { source: 'suggestion', target_id: sug3Id, vote: 'priority' }, ctx.founderToken, ctx.org1Id)).status, 200);

    // Intentar un 4to voto priority debe ser rechazado con 400
    const fourth = await apiPost('/gobernanza/mejoras/vote', { source: 'suggestion', target_id: sug4Id, vote: 'priority' }, ctx.founderToken, ctx.org1Id);
    assert.equal(fourth.status, 400);

    // Rechazar sug4 con motivo
    const rej = await apiPost('/gobernanza/mejoras/vote', {
      source: 'suggestion',
      target_id: sug4Id,
      vote: 'reject',
      reason: 'Prefiero mantener la vista simple por ahora',
    }, ctx.founderToken, ctx.org1Id);
    assert.equal(rej.status, 200);

    // Verificar desde Org 2 que el voto es único por usuario (mismo conteo y my_vote)
    const fromOrg2 = await apiGet('/gobernanza/mejoras', ctx.founderToken, ctx.org2Id);
    assert.equal(fromOrg2.status, 200);
    assert.equal(fromOrg2.data.my_priority_used, 3);
    const s4 = fromOrg2.data.items.find((i) => i.source === 'suggestion' && i.id === sug4Id);
    assert.ok(s4);
    assert.equal(s4.my_vote, 'reject');
    assert.equal(s4.counts.reject, 1);

    // Retirar un voto priority libera el cupo
    assert.equal((await apiPost('/gobernanza/mejoras/vote', { source: 'suggestion', target_id: sug3Id, vote: 'none' }, ctx.founderToken, ctx.org1Id)).status, 200);
    assert.equal((await apiPost('/gobernanza/mejoras/vote', { source: 'suggestion', target_id: sug4Id, vote: 'priority' }, ctx.founderToken, ctx.org1Id)).status, 200);
  });

  await runTest('Mejoras', 'Curación de sugerencias restringida al equipo dev y paso a implementadas', async () => {
    const nonDev = await apiPost(`/gobernanza/mejoras/sugerencias/${sug1Id}/resolver`, {
      status: 'implemented',
    }, ctx.borrowerToken, ctx.org1Id);
    assert.equal(nonDev.status, 403);

    const devRes = await apiPost(`/gobernanza/mejoras/sugerencias/${sug1Id}/resolver`, {
      status: 'implemented',
      resolution_note: 'Incluido en la versión de prueba',
    }, ctx.founderToken, ctx.org1Id);
    assert.equal(devRes.status, 200);

    const listAfter = await apiGet('/gobernanza/mejoras', ctx.founderToken, ctx.org1Id);
    assert.ok(listAfter.data.implemented.some((i) => i.source === 'suggestion' && i.id === sug1Id));
  });

  // ============================================================================
  // SUITE 14: Web Push VAPID (PWA Android Chrome & iOS Safari 16.4+)
  // ============================================================================
  console.log(`\n${c.bold}${c.magenta}▶ MÓDULO 14: Web Push VAPID (PWA)${c.reset}`);

  await runTest('WebPush', 'GET /membership/web-push/vapid-public-key entrega clave pública VAPID válida', async () => {
    const res = await apiGet('/membership/web-push/vapid-public-key');
    assert.equal(res.status, 200);
    assert.equal(res.data.enabled, true);
    assert.equal(typeof res.data.public_key, 'string');
    assert.ok(res.data.public_key.length >= 80, `Clave VAPID demasiado corta: ${res.data.public_key.length}`);
  });

  await runTest('WebPush', 'POST y DELETE /membership/web-push/subscribe registran, actualizan y eliminan suscripción', async () => {
    const testEndpoint = `https://fcm.googleapis.com/fcm/send/qa-test-${Date.now()}`;
    const subRes = await apiPost('/membership/web-push/subscribe', {
      endpoint: testEndpoint,
      keys: {
        p256dh: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U',
        auth: 'tBHItJI5svbpez7KI4CCXg',
      },
      user_agent: 'QA-Test-Suite/1.0',
    }, ctx.founderToken, ctx.org1Id);
    assert.equal(subRes.status, 200);
    assert.equal(subRes.data.status, 'subscribed');

    // Re-suscripción idempotente sobre el mismo endpoint
    const subRes2 = await apiPost('/membership/web-push/subscribe', {
      endpoint: testEndpoint,
      keys: {
        p256dh: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U',
        auth: 'tBHItJI5svbpez7KI4CCXg',
      },
      user_agent: 'QA-Test-Suite/1.1',
    }, ctx.founderToken, ctx.org1Id);
    assert.equal(subRes2.status, 200);
    assert.equal(subRes2.data.id, subRes.data.id);

    // Rechazar endpoint no-HTTPS
    const badRes = await apiPost('/membership/web-push/subscribe', {
      endpoint: 'http://insecure.example.com/push',
      keys: { p256dh: 'abc', auth: 'def' },
    }, ctx.founderToken, ctx.org1Id);
    assert.equal(badRes.status, 400);

    // Eliminar suscripción
    const delHttp = await fetch(`${API_BASE}/membership/web-push/subscribe?endpoint=${encodeURIComponent(testEndpoint)}`, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${ctx.founderToken}`,
        'X-Organization-ID': String(ctx.org1Id),
      },
    });
    const delData = await delHttp.json();
    assert.equal(delHttp.status, 200);
    assert.equal(delData.deleted, 1);
  });

  // ============================================================================
  // SUITE 15: Ingreso Biométrico (WebAuthn / Passkeys)
  // ============================================================================
  console.log(`\n${c.bold}${c.magenta}▶ MÓDULO 15: Ingreso Biométrico (WebAuthn / Passkeys)${c.reset}`);

  await runTest('Biometria', 'GET /auth/webauthn/credentials y POST /auth/webauthn/register/options generan reto WebAuthn válido', async () => {
    const listRes = await apiGet('/auth/webauthn/credentials', ctx.founderToken, ctx.org1Id);
    assert.equal(listRes.status, 200);
    assert.equal(listRes.data.enabled, true);
    assert.ok(Array.isArray(listRes.data.credentials));

    const optRes = await apiPost('/auth/webauthn/register/options', { device_name: 'QA Android' }, ctx.founderToken, ctx.org1Id, {
      Origin: 'https://mutualfam-qa.vercel.app',
    });
    assert.equal(optRes.status, 200);
    assert.ok(optRes.data.challenge_id);
    assert.equal(optRes.data.options.rp.id, 'mutualfam-qa.vercel.app');
    assert.ok(optRes.data.options.challenge);
    assert.equal(optRes.data.options.authenticatorSelection.userVerification, 'required');
  });

  await runTest('Biometria', 'Login biométrico rechaza cuenta sin huella (404), entrega reto discoverable (200) y rechaza reto inválido (400)', async () => {
    const noCred = await apiPost('/auth/webauthn/login/options', { email: 'jorgerojasve@gmail.com' }, null, null, {
      Origin: 'https://mutualfam-qa.vercel.app',
    });
    assert.equal(noCred.status, 404);

    const disc = await apiPost('/auth/webauthn/login/options', {}, null, null, {
      Origin: 'https://mutualfam-qa.vercel.app',
    });
    assert.equal(disc.status, 200);
    assert.ok(disc.data.challenge_id);
    assert.equal(disc.data.options.rpId, 'mutualfam-qa.vercel.app');

    const badVerify = await apiPost('/auth/webauthn/login/verify', {
      challenge_id: 'reto-inexistente-qa',
      credential: { id: 'fake' },
    });
    assert.equal(badVerify.status, 400);
  });

  // ============================================================================
  // RESUMEN Y REPORTE FINAL
  // ============================================================================
  console.log(`\n${c.bold}${c.cyan}====================================================================${c.reset}`);
  console.log(`${c.bold}${c.cyan}               📊 REPORTE DE RESULTADOS DE PRUEBAS QA               ${c.reset}`);
  console.log(`${c.bold}${c.cyan}====================================================================${c.reset}`);

  const passRate = ((passedTests / totalTests) * 100).toFixed(1);
  console.log(`\nTotal Pruebas Ejecutadas: ${c.bold}${totalTests}${c.reset}`);
  console.log(`Pruebas Superadas:        ${c.green}${c.bold}${passedTests}${c.reset}`);
  console.log(`Pruebas Fallidas:         ${failedTests === 0 ? c.green + '0' : c.red + c.bold + failedTests}${c.reset}`);
  console.log(`Tasa de Éxito:            ${passRate === '100.0' ? c.green : c.yellow}${c.bold}${passRate}%${c.reset}\n`);

    if (failedTests === 0) {
      console.log(`${c.bold}${c.green}🎉 ¡TODAS LAS FUNCIONALIDADES EN QA FUERON CERTIFICADAS EXITOSAMENTE (100%)!${c.reset}`);
      console.log(`${c.green}✔ El entorno de QA cumple con todos los criterios de aceptación para el pase a Producción.${c.reset}\n`);
      suiteExitCode = 0;
    } else {
      console.log(`${c.bold}${c.red}⚠️ SE DETECTARON FALLOS EN ${failedTests} PRUEBA(S).${c.reset}`);
      console.log(`${c.red}Revisa los mensajes de error antes de autorizar el pase a Producción.${c.reset}\n`);
      suiteExitCode = 1;
    }
  } catch (suiteErr) {
    console.error(`\n${c.red}${c.bold}Error durante la ejecución de las pruebas:${c.reset}`, suiteErr);
    suiteExitCode = 1;
  } finally {
    await restoreState();
  }

  process.exit(suiteExitCode);
}

executeTestSuite().catch((err) => {
  console.error(`\n${c.red}${c.bold}Error crítico en el runner de pruebas:${c.reset}`, err);
  process.exit(1);
});
