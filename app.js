// app.js
// Lógica principal del Tablero de Aportes, Presupuestos y Categorías Dinámicas de Socios
// Vinculado a la base de datos de Railway

const PARTNERS = ["Franco", "David", "Gabriel", "Sandra"];
const SOCIEDAD = "Sociedad (Crédito)";
const BBVA = "Crédito BBVA";

// Cómo se reparte un movimiento como aporte entre socios: [[socio, fracción], ...]
// Solo los aportes directos de un socio. Los créditos (Sociedad y BBVA) son de los 4 y no cuentan como aporte individual.
function partnerShares(tx) {
  if (PARTNERS.includes(tx.partner)) return [[tx.partner, 1]];
  return [];
}

function origenBadgeHtml(tx) {
  if (tx.partner === SOCIEDAD) {
    return `<span style="background:rgba(245,158,11,0.15); border:1px solid rgba(245,158,11,0.3); color:#f59e0b; padding:2px 8px; border-radius:12px; font-weight:600; font-size:0.78rem;">🏛️ Crédito Sociedad</span>`;
  }
  if (tx.partner === BBVA) {
    return `<span style="background:rgba(14,165,233,0.15); border:1px solid rgba(14,165,233,0.35); color:#38bdf8; padding:2px 8px; border-radius:12px; font-weight:600; font-size:0.78rem;">🏦 Crédito BBVA</span>`;
  }
  return `<span style="background:rgba(99,102,241,0.1); border:1px solid rgba(99,102,241,0.2); color:var(--primary-light); padding:2px 8px; border-radius:12px; font-weight:600; font-size:0.78rem;">👤 ${tx.partner}</span>`;
}
const TARGET_PER_PARTNER = 50000; // En USD
const TOTAL_PROJECT_TARGET = TARGET_PER_PARTNER * PARTNERS.length; // 200,000 USD

let state = {
  transactions: [],
  budgets: [],
  categories: [],
  dolarBlue: { compra: 0, venta: 0, promedio: 0 },
  activeTab: 'tab-aportes',
  searchQuery: ''
};

// Al iniciar la aplicación
document.addEventListener("DOMContentLoaded", async () => {
  initEventListeners();
  await loadDolarBlue();
  await loadState();
});

// 1. OBTENER VALOR DEL DÓLAR BLUE (API)
async function loadDolarBlue() {
  const widgetValue = document.getElementById("widget-dolar-value");
  try {
    widgetValue.textContent = "Cargando...";
    const response = await fetch("https://dolarapi.com/v1/dolares/blue");
    if (!response.ok) throw new Error("Error en API");
    
    const data = await response.json();
    const promedio = Math.round((data.compra + data.venta) / 2);
    state.dolarBlue = {
      compra: data.compra,
      venta: data.venta,
      promedio: promedio,
      fecha: new Date(data.fechaActualizacion).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    };
    
    widgetValue.innerHTML = `<strong>$${formatNumber(promedio)}</strong> <span style="font-size:0.75rem;color:var(--text-muted);margin-left:4px;">(Promedio entre compra $${formatNumber(data.compra)} y venta $${formatNumber(data.venta)})</span>`;
  } catch (e) {
    console.error("Fallo al cargar cotización de Dólar Blue:", e);
    widgetValue.innerHTML = `<span class="text-danger">Error de red</span>`;
    state.dolarBlue = { compra: 1545, venta: 1545, promedio: 1545 }; // Respaldo
  }
}

// 2. CARGAR EL ESTADO DESDE EL STORAGE
async function loadState() {
  const loader = document.createElement("div");
  loader.id = "global-loading";
  loader.style.cssText = "position:fixed;top:20px;right:20px;background:var(--primary);padding:8px 16px;border-radius:20px;font-size:0.8rem;z-index:9999;";
  loader.textContent = "Sincronizando con base de datos...";
  document.body.appendChild(loader);

  try {
    // Obtener transacciones, presupuestos, categorías y meta global en paralelo
    const [transactions, budgets, categories, targetBudget] = await Promise.all([
      window.AppStorage.getData(),
      window.AppStorage.getBudgets(),
      window.AppStorage.getCategories(),
      window.AppStorage.getTargetBudget()
    ]);
    
    state.transactions = (transactions || []).map((tx, idx) => ({ ...tx, _idx: idx }));
    state.budgets = budgets;
    state.categories = categories;
    state.targetBudget = targetBudget;
  } catch (e) {
    console.error("Error al cargar estado del backend:", e);
    alert("No se pudo conectar con el servidor de bases de datos.");
  } finally {
    const el = document.getElementById("global-loading");
    if (el) el.remove();
  }

  // Cheques: se cargan aparte para que una falla no frene el resto de la app
  try {
    state.cheques = await window.AppStorage.getCheques();
  } catch (e) {
    console.error("No se pudieron cargar los cheques:", e);
    state.cheques = state.cheques || [];
  }

  try {
    state.cuotasBbva = await window.AppStorage.getCuotasBbva();
  } catch (e) {
    console.error("No se pudieron cargar las cuotas BBVA:", e);
    state.cuotasBbva = state.cuotasBbva || [];
  }

  // Cargar selectores dinámicos de categorías
  renderCategories();
  
  // Cargar opciones en el select de transacciones (asociar a presupuesto)
  loadBudgetSelectOptions();

  // Cargar sugerencias de proveedores autogeneradas
  populateProviderSuggestions();

  // Renderizar componentes
  renderAll();
}

// Helper global: Determinar si un movimiento es un Gasto/Pago a Proveedor (true) o un Ingreso de Fondos a Caja sin gastar aún (false)
function isExpenseTransaction(tx) {
  if (tx.is_expense === true || tx.is_expense === "true") return true;
  if (tx.is_expense === false || tx.is_expense === "false") return false;
  // El ingreso inicial del crédito de $60M es un ingreso a caja
  if (tx.id === "92b84a76-20f6-4272-8aa6-e9ad22295f3e") return false;
  if (tx.budget_id) return true;
  const c = (tx.concept || "").toLowerCase();
  if (c.includes("aporte de capital inicial") || c.includes("ingreso de crédito") || c.includes("ingreso credito")) {
    return false;
  }
  if (tx.provider && tx.provider.trim() !== "" && tx.provider.trim() !== tx.partner) {
    return true;
  }
  return false;
}

// Helper global: Formatear bloque visual de comentarios si existen
function formatCommentsHtml(tx) {
  const comments = tx.comments || (tx.rawTx && tx.rawTx.comments) || "";
  if (!comments || !comments.trim()) return "";
  return `<div style="font-size:0.78rem; color:var(--text-muted); margin-top:3px; font-style:italic;">💬 ${comments}</div>`;
}

function renderCategories() {
  const datalist = document.getElementById("category-suggestions");
  const filterTx = document.getElementById("filter-fase");
  const filterBg = document.getElementById("filter-budget-fase");

  const PHASE_ORDER = [
    "Fase 1: Obra Civil y Estructuras",
    "Fase 2: Insonorización, Pisos y Climatización",
    "Fase 3: Equipamiento de Frío y Cocina",
    "Fase 4: Tecnología, Audio, Luces y POS",
    "Fase 5: Mobiliario, Ambientación y Apertura"
  ];

  // Recolectar categorías de la base de datos + categorías libres escritas en transacciones o presupuestos
  const uniqueCatsMap = {};
  PHASE_ORDER.forEach(p => { uniqueCatsMap[p] = true; });
  state.categories.forEach(c => {
    if (c && c.name && c.name.trim()) uniqueCatsMap[c.name.trim()] = true;
  });
  state.transactions.forEach(tx => {
    if (tx.phase && tx.phase.trim()) uniqueCatsMap[tx.phase.trim()] = true;
  });
  state.budgets.forEach(b => {
    if (b.phase && b.phase.trim()) uniqueCatsMap[b.phase.trim()] = true;
  });

  let cats = Object.keys(uniqueCatsMap);
  cats.sort((a, b) => {
    const getIndex = (name) => {
      const idx = PHASE_ORDER.findIndex(p => name.startsWith(p.split(':')[0]));
      return idx === -1 ? 99 : idx;
    };
    const idxA = getIndex(a);
    const idxB = getIndex(b);
    if (idxA !== idxB) return idxA - idxB;
    return a.localeCompare(b);
  });

  const currentFilterTxVal = filterTx ? filterTx.value : "";
  const currentFilterBgVal = filterBg ? filterBg.value : "";

  if (datalist) {
    datalist.innerHTML = cats.map(c => `<option value="${c}">`).join('');
  }

  if (filterTx) {
    filterTx.innerHTML = '<option value="">Todos los Rubros / Categorías</option>' + cats.map(c => `<option value="${c}">${c}</option>`).join('');
    if (cats.includes(currentFilterTxVal)) filterTx.value = currentFilterTxVal;
  }

  if (filterBg) {
    filterBg.innerHTML = '<option value="">Todos los Rubros / Categorías</option>' + cats.map(c => `<option value="${c}">${c}</option>`).join('');
    if (cats.includes(currentFilterBgVal)) filterBg.value = currentFilterBgVal;
  }
}

const populateCategoryDropdowns = renderCategories;

// Carga las opciones de presupuestos activos en el formulario de aportes
function loadBudgetSelectOptions() {
  const select = document.getElementById("tx-budget-id");
  if (!select || select.tagName !== "SELECT") return;
  select.innerHTML = '<option value="">Sin presupuesto predefinido (Gasto Libre)</option>';
  
  // Agrupar por fase/categoría para orden
  const phases = {};
  state.budgets.forEach(b => {
    if (!phases[b.phase]) phases[b.phase] = [];
    phases[b.phase].push(b);
  });

  for (const phaseName in phases) {
    const group = document.createElement("optgroup");
    group.label = phaseName;
    phases[phaseName].forEach(b => {
      const option = document.createElement("option");
      option.value = b.id;
      const amtFormatted = b.currency === "USD" ? `USD ${formatNumber(b.amount)}` : `$ ${formatNumber(b.amount)} ARS`;
      option.textContent = `${b.concept} (${amtFormatted})`;
      group.appendChild(option);
    });
    select.appendChild(group);
  }
}

// Sugerencias inteligentes de proveedores basadas en los existentes + por defecto
function populateProviderSuggestions() {
  const datalist = document.getElementById("provider-suggestions");
  if (!datalist) return;
  datalist.innerHTML = "";

  const defaultProviders = [
    "Fudo", "Mercado Libre", "Pinturería Tandil", "Corralón de Materiales",
    "Electricista Matriculado", "Plomero / Albañil", "Techista", "Herrería / Vidriería",
    "Durlock / Especialista Acústico", "Climatización Comercial", "Equipamiento Cervecero",
    "Gastronomía Industrial", "Sonido Profesional", "Bazar Mayorista", "Fábrica Muebles Gastronómicos"
  ];

  const providers = new Set(defaultProviders);
  state.transactions.forEach(t => { if (t.provider && t.provider.trim()) providers.add(t.provider.trim()); });
  state.budgets.forEach(b => { if (b.provider && b.provider.trim()) providers.add(b.provider.trim()); });

  providers.forEach(p => {
    const option = document.createElement("option");
    option.value = p;
    datalist.appendChild(option);
  });
}

// 3. RENDERIZADO GLOBAL
function renderAll() {
  renderAdminUI();
  calculateAndRenderDashboard();
  renderPartners();
  renderEqualizationTable();
  renderCaja();
  renderResumenCuenta();
  renderPayments();
  renderCuanto();
  renderCheques();
  renderCuotas();
  renderTransactions();
  calculateAndRenderBudgetDashboard();
  renderBudgets();
  toggleTabButtons();
}

// 4. CALCULAR Y RENDERIZAR DASHBOARD GENERAL (100% BASE PESOS ARS)
function calculateAndRenderDashboard() {
  let totalUSDCollected = 0;
  let totalARSCollected = 0;
  let totalUSDDirect = 0;
  
  const partnerStats = {};
  PARTNERS.forEach(p => {
    partnerStats[p] = { usdDirect: 0, arsTotal: 0, usdEquiv: 0, totalUsdValue: 0, arsEquivOfUsd: 0, totalArsValue: 0 };
  });

  const rateToday = state.dolarBlue.promedio || 1545;

  state.transactions.forEach(tx => {
    const amount = parseFloat(tx.amount);
    const rate = parseFloat(tx.rate || 1);
    const rateUsed = rate > 1 ? rate : rateToday;
    
    if (tx.currency === "USD") {
      totalUSDDirect += amount;
      totalUSDCollected += amount;
      const arsEquiv = amount * rateUsed;
      totalARSCollected += arsEquiv;
      partnerShares(tx).forEach(([p, f]) => {
        partnerStats[p].usdDirect += amount * f;
        partnerStats[p].totalUsdValue += amount * f;
        partnerStats[p].arsEquivOfUsd += arsEquiv * f;
        partnerStats[p].totalArsValue += arsEquiv * f;
      });
    } else {
      const usdEquiv = amount / rateUsed;
      totalARSCollected += amount;
      totalUSDCollected += usdEquiv;
      partnerShares(tx).forEach(([p, f]) => {
        partnerStats[p].arsTotal += amount * f;
        partnerStats[p].usdEquiv += usdEquiv * f;
        partnerStats[p].totalUsdValue += usdEquiv * f;
        partnerStats[p].totalArsValue += amount * f;
      });
    }
  });

  state.partnerStats = partnerStats;

  const targetBudget = state.targetBudget || 300000000; // $300.000.000 ARS
  const progressPercent = Math.min((totalARSCollected / targetBudget) * 100, 100).toFixed(1);
  
  const fillElem = document.getElementById("dash-progress-fill");
  if (fillElem) fillElem.style.width = `${progressPercent}%`;
  const textElem = document.getElementById("dash-progress-text");
  if (textElem) textElem.textContent = `${progressPercent}%`;
  
  const dashTotalArs = document.getElementById("dash-total-ars");
  if (dashTotalArs) dashTotalArs.textContent = formatCurrency(totalARSCollected, "ARS");
  
  const dashTargetArs = document.getElementById("dash-target-ars");
  if (dashTargetArs) dashTargetArs.textContent = formatCurrency(targetBudget, "ARS");
  
  const dashUsdRef = document.getElementById("dash-usd-ref");
  if (dashUsdRef) dashUsdRef.textContent = `USD ${formatNumber(Math.round(totalUSDCollected))}`;
  
  const dashUsdDirect = document.getElementById("dash-usd-direct");
  if (dashUsdDirect) dashUsdDirect.textContent = formatCurrency(totalUSDDirect, "USD");
  
  const dashUsdDirectArs = document.getElementById("dash-usd-direct-ars");
  if (dashUsdDirectArs) dashUsdDirectArs.textContent = `Equiv. ${formatCurrency(totalUSDDirect * rateToday, "ARS")}`;
}

// 5. RENDERIZAR TARJETAS DE SOCIOS (CON METAS Y APORTES EN PESOS ARS)
function renderPartners() {
  const container = document.getElementById("partners-grid");
  if (!container) return;
  container.innerHTML = "";

  // Encontrar el aporte máximo en Pesos
  let maxARS = 0;
  PARTNERS.forEach(p => {
    const st = state.partnerStats[p];
    const val = st ? (st.totalArsValue || (st.arsTotal + st.arsEquivOfUsd)) : 0;
    if (val > maxARS) maxARS = val;
  });

  // Ordenar socios de mayor a menor aportante en Pesos (líder primero)
  const sortedPartners = [...PARTNERS].sort((a, b) => {
    const stA = state.partnerStats[a];
    const valA = stA ? (stA.totalArsValue || (stA.arsTotal + stA.arsEquivOfUsd)) : 0;
    const stB = state.partnerStats[b];
    const valB = stB ? (stB.totalArsValue || (stB.arsTotal + stB.arsEquivOfUsd)) : 0;
    return valB - valA;
  });

  sortedPartners.forEach(partnerName => {
    const stats = state.partnerStats[partnerName] || { usdDirect: 0, arsTotal: 0, totalUsdValue: 0, arsEquivOfUsd: 0, totalArsValue: 0 };
    const totalArsVal = stats.totalArsValue || (stats.arsTotal + stats.arsEquivOfUsd);
    
    // Diferencia respecto al líder máximo
    const diffARS = Math.max(maxARS - totalArsVal, 0);
    const isLevel = diffARS < 100;
    const percentage = Math.min((totalArsVal / TARGET_PER_PARTNER) * 100, 100).toFixed(1);

    const card = document.createElement("div");
    card.className = `partner-card ${isLevel ? "completed" : ""}`;
    card.style.cursor = "pointer";
    card.title = "Haz clic para ver el detalle de aportes con fechas";
    card.onclick = () => showPartnerHistory(partnerName);

    card.innerHTML = `
      <div class="partner-card-header">
        <span class="partner-name">${partnerName}</span>
        <span class="partner-percentage">${percentage}%</span>
      </div>
      <div class="progress-container" style="height: 6px; margin: 5px 0;">
        <div class="progress-bar-fill" style="width: ${percentage}%; background: ${isLevel ? 'var(--success)' : 'var(--primary)'}"></div>
      </div>
      <div class="partner-metrics">
        <div class="metric-row">
          <span class="metric-label">Aportado ($ARS)</span>
          <span class="metric-val ${isLevel ? 'completed' : ''}">${formatCurrency(totalArsVal, "ARS")}</span>
        </div>
        <div class="metric-row">
          <span class="metric-label">Falta para Igualar</span>
          <span class="metric-val ${isLevel ? 'completed' : 'remaining'}">${isLevel ? "Completado" : formatCurrency(diffARS, "ARS")}</span>
        </div>
        <div style="display:flex; justify-content:space-between; align-items:center; margin-top:8px; padding-top:6px; border-top:1px solid rgba(255,255,255,0.06); font-size:0.78rem; color:var(--text-muted);">
          <span>Ref. USD: <strong>USD ${formatNumber(Math.round(stats.totalUsdValue))}</strong></span>
          <span style="color:var(--primary-light);">Ver detalle ➔</span>
        </div>
      </div>
    `;
    container.appendChild(card);
  });
}

// Modal de detalle e historial de aportes con fechas de un socio
function showPartnerHistory(partnerName) {
  const modalName = document.getElementById("modal-partner-name");
  const modalSummary = document.getElementById("modal-partner-summary");
  const modalList = document.getElementById("modal-partner-tx-list");

  if (!modalName || !modalList) return;

  const stats = state.partnerStats[partnerName] || { usdDirect: 0, arsTotal: 0, totalUsdValue: 0, arsEquivOfUsd: 0 };
  const txs = state.transactions.filter(t => t.partner === partnerName)
    .sort((a, b) => {
      const timeA = new Date(a.date).getTime() || 0;
      const timeB = new Date(b.date).getTime() || 0;
      if (timeB !== timeA) return timeB - timeA;
      return (b._idx ?? 0) - (a._idx ?? 0);
    });

  modalName.textContent = `Aportes de ${partnerName}`;

  // Calcular equivalencias exactas por cada transacción
  let directUsd = 0;
  let directUsdArsEquiv = 0;
  let totalArs = 0;
  let totalArsUsdEquiv = 0;

  txs.forEach(tx => {
    const amt = parseFloat(tx.amount);
    const rate = parseFloat(tx.rate || 1);
    const rateUsed = rate > 1 ? rate : (state.dolarBlue.promedio || 1545);
    
    if (tx.currency === 'USD') {
      directUsd += amt;
      directUsdArsEquiv += (amt * rateUsed);
    } else {
      totalArs += amt;
      totalArsUsdEquiv += (amt / rateUsed);
    }
  });

  const totalUsdCombined = directUsd + totalArsUsdEquiv;

  modalSummary.innerHTML = `
    <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px; margin-bottom:10px;">
      <!-- BLOQUE USD -->
      <div style="background:rgba(16,185,129,0.08); border:1px solid rgba(16,185,129,0.2); border-radius:12px; padding:12px;">
        <div style="font-size:0.78rem; color:var(--text-muted); margin-bottom:4px;">Aporte Dólares (USD)</div>
        <div style="font-size:1.3rem; font-weight:700; color:#10b981; font-family:'Outfit',sans-serif;">
          USD ${formatNumber(directUsd)}
        </div>
        <div style="font-size:0.78rem; color:var(--text-muted); margin-top:4px;">
          ${directUsd > 0 ? `≈ $ ${formatNumber(directUsdArsEquiv)} ARS` : 'Sin aportes en USD'}
        </div>
      </div>

      <!-- BLOQUE ARS -->
      <div style="background:rgba(99,102,241,0.08); border:1px solid rgba(99,102,241,0.2); border-radius:12px; padding:12px;">
        <div style="font-size:0.78rem; color:var(--text-muted); margin-bottom:4px;">Aporte Pesos (ARS)</div>
        <div style="font-size:1.3rem; font-weight:700; color:var(--primary-light); font-family:'Outfit',sans-serif;">
          $ ${formatNumber(totalArs)} ARS
        </div>
        <div style="font-size:0.78rem; color:var(--text-muted); margin-top:4px;">
          ${totalArs > 0 ? `≈ USD ${formatNumber(totalArsUsdEquiv)}` : 'Sin aportes en ARS'}
        </div>
      </div>
    </div>

    <div style="background:rgba(255,255,255,0.03); border-radius:8px; padding:8px 12px; font-size:0.76rem; color:var(--text-muted); display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:6px;">
      <span>ℹ️ Los montos en otra moneda son solo equivalencias al tipo de cambio (no se suman).</span>
      <span style="color:var(--text-main); font-weight:600;">Total: USD ${formatNumber(totalUsdCombined)}</span>
    </div>
  `;

  modalList.innerHTML = "";

  if (txs.length === 0) {
    modalList.innerHTML = `<div style="text-align:center; color:var(--text-muted); padding:20px;">Sin aportes registrados para este socio.</div>`;
  } else {
    txs.forEach(tx => {
      const amt = parseFloat(tx.amount);
      const rate = parseFloat(tx.rate || 1);
      const rateUsed = rate > 1 ? rate : (state.dolarBlue.promedio || 1545);
      const dateFormatted = formatDate(tx.date);
      
      const associatedBudget = state.budgets.find(b => b.id === tx.budget_id);
      const budgetText = associatedBudget ? `📌 Presupuesto: ${associatedBudget.concept}` : (tx.phase || 'Gasto / Aporte General');
      
      const equivText = tx.currency === 'USD'
        ? `≈ $ ${formatNumber(amt * rateUsed)} ARS`
        : `≈ USD ${formatNumber(amt / rateUsed)}`;

      const card = document.createElement("div");
      card.style.cssText = "background:rgba(255,255,255,0.04); border:1px solid var(--border-color); border-radius:10px; padding:12px; font-size:0.85rem;";
      card.innerHTML = `
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
          <span style="color:var(--text-muted); font-size:0.8rem; font-weight:500;">📅 ${dateFormatted}</span>
          <strong style="font-size:0.95rem; color:${tx.currency === 'USD' ? '#34d399' : 'var(--primary-light)'}">
            ${formatCurrency(amt, tx.currency)}
          </strong>
        </div>
        <div style="font-weight:600; color:var(--text-main); margin-bottom:2px;">${tx.concept}</div>
        ${formatCommentsHtml(tx)}
        <div style="font-size:0.78rem; color:var(--text-muted); display:flex; justify-content:space-between; flex-wrap:wrap; gap:4px; margin-top:4px;">
          <span>${tx.provider ? `Proveedor: <strong>${tx.provider}</strong>` : ''}</span>
          <span>${equivText} <span style="font-size:0.7rem;">(Dólar: $${formatNumber(rateUsed)})</span></span>
        </div>
        <div style="font-size:0.75rem; color:var(--success-light); margin-top:4px;">${budgetText}</div>
      `;
      modalList.appendChild(card);
    });
  }

  openModal("modal-partner-history");
}

// Abrir modal con el desglose de salidas del dinero del Crédito de la Sociedad
function openCreditOutputsModal() {
  const modalSummary = document.getElementById("modal-credito-summary");
  const modalList = document.getElementById("modal-credito-tx-list");
  
  if (!modalSummary || !modalList) return;
  modalList.innerHTML = "";

  const rateToday = state.dolarBlue.promedio || 1545;

  let totalCreditARS = 0;
  let usedCreditARS = 0;

  state.transactions.forEach(tx => {
    if (tx.partner === "Sociedad (Crédito)") {
      const amt = parseFloat(tx.amount);
      const rate = parseFloat(tx.rate || 1);
      const rateUsed = rate > 1 ? rate : rateToday;
      const arsVal = tx.currency === 'USD' ? amt * rateUsed : amt;

      if (isExpenseTransaction(tx)) {
        usedCreditARS += arsVal;
      } else {
        totalCreditARS += arsVal;
      }
    }
  });

  const availableCreditARS = Math.max(totalCreditARS - usedCreditARS - (cuotasPagosPorPozo()[SOCIEDAD] || 0), 0);

  modalSummary.innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
      <div>
        <div style="font-size:0.75rem; color:var(--text-muted);">Crédito Ingresado</div>
        <strong style="color:var(--text-main); font-size:1.02rem;">$ ${formatNumber(Math.round(totalCreditARS))} ARS</strong>
      </div>
      <div>
        <div style="font-size:0.75rem; color:var(--text-muted);">Total Usado en Obra</div>
        <strong style="color:var(--warning); font-size:1.02rem;">$ ${formatNumber(Math.round(usedCreditARS))} ARS</strong>
      </div>
      <div>
        <div style="font-size:0.75rem; color:var(--text-muted);">Disponible Actual</div>
        <strong style="color:var(--success); font-size:1.02rem;">$ ${formatNumber(Math.round(availableCreditARS))} ARS</strong>
      </div>
    </div>
  `;

  // Filtrar las salidas pagadas con dinero del Crédito
  const creditOutputs = state.transactions
    .filter(tx => tx.partner === "Sociedad (Crédito)" && isExpenseTransaction(tx))
    .sort((a, b) => new Date(b.date) - new Date(a.date));

  if (creditOutputs.length === 0) {
    modalList.innerHTML = `<div style="text-align:center; color:var(--text-muted); padding:30px 10px; font-size:0.9rem;">Aún no se registraron salidas de dinero del crédito.</div>`;
  } else {
    creditOutputs.forEach(tx => {
      const dateFormatted = formatDate(tx.date);
      const amt = parseFloat(tx.amount);
      const rate = parseFloat(tx.rate || 1);
      const rateUsed = rate > 1 ? rate : rateToday;
      const arsVal = tx.currency === 'USD' ? amt * rateUsed : amt;
      const associatedBudget = state.budgets.find(b => b.id === tx.budget_id);
      const rubroLabel = associatedBudget ? associatedBudget.concept : (tx.phase || 'Gasto Libre');

      const card = document.createElement("div");
      card.style.cssText = "background:rgba(245,158,11,0.05); border:1px solid rgba(245,158,11,0.2); border-radius:10px; padding:12px; font-size:0.85rem;";
      card.innerHTML = `
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
          <span style="color:var(--text-muted); font-size:0.8rem; font-weight:500;">📅 ${dateFormatted}</span>
          <strong style="font-size:0.95rem; color:#ef4444;">
            - $ ${formatNumber(Math.round(arsVal))} ARS
          </strong>
        </div>
        <div style="font-weight:600; color:var(--text-main); margin-bottom:2px;">${tx.concept}</div>
        ${formatCommentsHtml(tx)}
        <div style="font-size:0.78rem; color:var(--text-muted); display:flex; justify-content:space-between; flex-wrap:wrap; gap:4px; margin-top:4px;">
          <span>${tx.provider ? `Proveedor: <strong>${tx.provider}</strong>` : ''}</span>
          <span>📌 Categoría: <strong>${rubroLabel}</strong></span>
        </div>
        ${window.AppStorage.isAdmin() ? `
          <div style="display:flex; justify-content:flex-end; gap:6px; margin-top:8px; border-top:1px solid rgba(255,255,255,0.05); padding-top:6px;">
            <button class="btn btn-secondary btn-small" onclick="closeModal('modal-credito-history'); editTransaction('${tx.id}')">Editar</button>
            <button class="btn btn-danger btn-small" onclick="closeModal('modal-credito-history'); deleteTransaction('${tx.id}')">Borrar</button>
          </div>
        ` : ''}
      `;
      modalList.appendChild(card);
    });
  }

  openModal("modal-credito-history");
}

// Helper para buscador global
function matchesSearch(text, query) {
  if (!query) return true;
  if (!text) return false;
  return text.toLowerCase().includes(query.toLowerCase());
}

// 6a. ¿CUÁNTO GASTÉ? — buscador con total + gastos agrupados
// Búsqueda tolerante: sin acentos, y por raíz de palabra ("techo" ≈ "techista", "plomería" ≈ "plomero")
const CUANTO_STOPWORDS = new Set(["de","del","la","el","los","las","y","e","en","a","al","para","con","por","un","una",
  "cuanto","cuánto","total","gaste","gasté","gastado","gasto","gastos","pago","pagos","pague","pagué","arreglo","arreglos","costo","costó","me","se"]);

function normText(str) {
  return (str || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
}

function stemWord(w) {
  const endings = ["erias","eria","istas","ista","eros","eras","ero","era","ciones","cion","os","as","es","o","a","e","s"];
  for (const end of endings) {
    if (w.endsWith(end) && w.length - end.length >= 4) return w.slice(0, -end.length);
  }
  return w;
}

function cuantoQueryStems(query) {
  return normText(query).split(/[^a-z0-9ñ]+/).filter(w => w && !CUANTO_STOPWORDS.has(w)).map(stemWord);
}

function cuantoMatches(text, stems) {
  if (stems.length === 0) return false;
  const words = normText(text).split(/[^a-z0-9ñ]+/).filter(Boolean);
  return stems.every(q => words.some(w => w.startsWith(q) || stemWord(w).startsWith(q)));
}

function cuantoExpenseRows() {
  const rateToday = state.dolarBlue.promedio || 1545;
  return state.transactions.filter(isExpenseTransaction).map(tx => {
    const amt = parseFloat(tx.amount) || 0;
    const rate = parseFloat(tx.rate || 1);
    const rateUsed = rate > 1 ? rate : rateToday;
    const ars = tx.currency === "USD" ? amt * rateUsed : amt;
    const usd = tx.currency === "USD" ? amt : amt / rateUsed;
    const budget = tx.budget_id ? state.budgets.find(b => b.id === tx.budget_id) : null;
    const trabajo = budget ? budget.concept : (tx.concept || "Sin detalle");
    const proveedor = (tx.provider || "").trim() || "Sin proveedor";
    const rubro = (tx.phase || "General").split(":").pop().trim() || "General";
    const searchText = [tx.concept, tx.provider, tx.phase, tx.comments, tx.partner,
      budget ? budget.concept : "", budget ? budget.provider : ""].join(" ");
    return { tx, ars, usd, trabajo, proveedor, rubro, searchText };
  });
}

function cuantoPaymentListHtml(rows) {
  return rows.slice().sort((a, b) => (b.tx.date || "").localeCompare(a.tx.date || "")).map(r => `
    <div class="mobile-tx-card" style="display:block; margin-bottom:8px;">
      <div style="display:flex; justify-content:space-between; gap:10px; align-items:flex-start;">
        <div style="min-width:0;">
          <div style="font-weight:600;">${escapeAttr(r.tx.concept || r.trabajo)}</div>
          <div class="text-muted" style="font-size:0.8rem;">${formatDate(r.tx.date)} · ${escapeAttr(r.proveedor)} · pagó ${escapeAttr(r.tx.partner)}</div>
          ${r.tx.comments ? `<div class="text-muted" style="font-size:0.8rem; font-style:italic;">${escapeAttr(r.tx.comments)}</div>` : ""}
        </div>
        <div style="text-align:right; white-space:nowrap;">
          <div style="font-weight:700;">${formatCurrency(r.tx.amount, r.tx.currency)}</div>
          ${r.tx.currency === "USD" ? `<div class="text-muted" style="font-size:0.75rem;">≈ ${formatCurrency(r.ars, "ARS")}</div>` : ""}
        </div>
      </div>
    </div>`).join("");
}

function cuantoTotalsHtml(rows, title) {
  const ars = rows.reduce((s, r) => s + r.ars, 0);
  const usd = rows.reduce((s, r) => s + r.usd, 0);
  return `
    <div style="display:flex; flex-wrap:wrap; gap:12px; align-items:baseline; margin-bottom:12px;">
      <div style="font-size:0.9rem;">${title}</div>
      <div style="font-size:1.8rem; font-weight:800; color:var(--primary-light);">${formatCurrency(ars, "ARS")}</div>
      <div class="text-muted">≈ ${formatCurrency(usd, "USD")} · ${rows.length} ${rows.length === 1 ? "pago" : "pagos"}</div>
    </div>`;
}

function renderCuanto() {
  const resultEl = document.getElementById("cuanto-result");
  const groupsEl = document.getElementById("cuanto-groups");
  if (!resultEl || !groupsEl) return;

  const rows = cuantoExpenseRows();
  const query = document.getElementById("cuanto-q").value.trim();
  const stems = cuantoQueryStems(query);

  if (!query) {
    resultEl.innerHTML = cuantoTotalsHtml(rows, "Total gastado en la obra:");
  } else if (stems.length === 0) {
    resultEl.innerHTML = `<div class="text-muted">Escribí qué querés buscar (ej: techo).</div>`;
  } else {
    const found = rows.filter(r => cuantoMatches(r.searchText, stems));
    resultEl.innerHTML = found.length
      ? cuantoTotalsHtml(found, `Gastado en "<strong>${escapeAttr(query)}</strong>":`) + cuantoPaymentListHtml(found)
      : `<div class="text-muted">No encontré pagos con "${escapeAttr(query)}". Probá con otra palabra o mirá la lista de abajo.</div>`;
  }

  const groupBy = document.getElementById("cuanto-group").value;
  const groups = {};
  rows.forEach(r => {
    const key = r[groupBy];
    if (!groups[key]) groups[key] = { name: key, ars: 0, usd: 0, rows: [] };
    groups[key].ars += r.ars;
    groups[key].usd += r.usd;
    groups[key].rows.push(r);
  });
  const total = rows.reduce((s, r) => s + r.ars, 0) || 1;
  const sorted = Object.values(groups).sort((a, b) => b.ars - a.ars);

  groupsEl.innerHTML = "";
  sorted.forEach(g => {
    const pct = (g.ars / total) * 100;
    const item = document.createElement("div");
    item.className = "mobile-tx-card";
    item.style.cssText = "display:block; margin-bottom:8px; cursor:pointer;";
    item.innerHTML = `
      <div style="display:flex; justify-content:space-between; gap:10px; align-items:center;">
        <div style="min-width:0;">
          <div style="font-weight:600;">${escapeAttr(g.name)}</div>
          <div class="text-muted" style="font-size:0.8rem;">${g.rows.length} ${g.rows.length === 1 ? "pago" : "pagos"} · ${pct.toFixed(1)}% del total</div>
        </div>
        <div style="text-align:right; white-space:nowrap;">
          <div style="font-weight:700;">${formatCurrency(g.ars, "ARS")}</div>
          <div class="text-muted" style="font-size:0.75rem;">≈ ${formatCurrency(g.usd, "USD")}</div>
        </div>
      </div>
      <div class="progress-container" style="height:4px; margin:8px 0 0;"><div class="progress-bar-fill" style="width:${pct}%;"></div></div>
      <div class="cuanto-detail hidden" style="margin-top:10px;">${cuantoPaymentListHtml(g.rows)}</div>`;
    item.addEventListener("click", () => item.querySelector(".cuanto-detail").classList.toggle("hidden"));
    groupsEl.appendChild(item);
  });
}

// 6b. RENDERIZAR TABLA E HISTORIAL DE PAGOS A PROVEEDORES Y OBRAS
function renderPayments() {
  const filterOrigenElem = document.getElementById("filter-pagos-origen");
  const filterOrigen = filterOrigenElem ? filterOrigenElem.value : "";
  const tableBody = document.getElementById("pagos-table-body");
  const mobileList = document.getElementById("mobile-pagos-list");
  
  if (!tableBody || !mobileList) return;
  tableBody.innerHTML = "";
  mobileList.innerHTML = "";

  const rateToday = state.dolarBlue.promedio || 1545;

  let totalPaidARS = 0;
  let paidWithCreditARS = 0;
  let paidWithSociosARS = 0;

  const payments = state.transactions.filter(tx => {
    if (!isExpenseTransaction(tx)) return false;
    if (filterOrigen && tx.partner !== filterOrigen) return false;

    if (state.searchQuery) {
      const searchTarget = `${tx.partner} ${tx.concept} ${tx.provider || ''} ${tx.phase} ${tx.comments || ''} ${tx.currency} ${tx.amount}`;
      return matchesSearch(searchTarget, state.searchQuery);
    }
    return true;
  }).sort((a, b) => {
    const timeA = new Date(a.date).getTime() || 0;
    const timeB = new Date(b.date).getTime() || 0;
    if (timeB !== timeA) return timeB - timeA;
    return (b._idx ?? 0) - (a._idx ?? 0);
  });

  // Sumar únicamente los pagos reales a proveedores
  let paidWithSociedadARS = 0;
  let paidWithBbvaARS = 0;
  state.transactions.forEach(tx => {
    if (isExpenseTransaction(tx)) {
      const amt = parseFloat(tx.amount);
      const rate = parseFloat(tx.rate || 1);
      const rateUsed = rate > 1 ? rate : rateToday;
      const arsVal = tx.currency === 'USD' ? amt * rateUsed : amt;

      totalPaidARS += arsVal;
      if (tx.partner === SOCIEDAD) {
        paidWithCreditARS += arsVal;
        paidWithSociedadARS += arsVal;
      } else if (tx.partner === BBVA) {
        paidWithCreditARS += arsVal;
        paidWithBbvaARS += arsVal;
      } else {
        paidWithSociosARS += arsVal;
      }
    }
  });

  const totalElem = document.getElementById("pagos-total-ars");
  if (totalElem) totalElem.textContent = `$ ${formatNumber(Math.round(totalPaidARS))} ARS`;

  const credElem = document.getElementById("pagos-credito-ars");
  if (credElem) credElem.textContent = `$ ${formatNumber(Math.round(paidWithCreditARS))} ARS`;
  const credDesglose = document.getElementById("pagos-credito-desglose");
  if (credDesglose) credDesglose.textContent = `🏛️ Sociedad $ ${formatNumber(Math.round(paidWithSociedadARS))} · 🏦 BBVA $ ${formatNumber(Math.round(paidWithBbvaARS))}`;

  const sociosElem = document.getElementById("pagos-socios-ars");
  if (sociosElem) sociosElem.textContent = `$ ${formatNumber(Math.round(paidWithSociosARS))} ARS`;

  if (payments.length === 0) {
    tableBody.innerHTML = `<tr><td colspan="8" style="text-align:center;color:var(--text-muted);padding:30px;">No se registraron pagos a proveedores todavía.</td></tr>`;
    mobileList.innerHTML = `<div style="text-align:center;color:var(--text-muted);padding:30px 10px;font-size:0.9rem;">No hay pagos registrados.</div>`;
    return;
  }

  payments.forEach(tx => {
    const amount = parseFloat(tx.amount);
    const rate = parseFloat(tx.rate || 1);
    const rateUsed = rate > 1 ? rate : rateToday;
    const dateFormatted = formatDate(tx.date);
    
    const associatedBudget = state.budgets.find(b => b.id === tx.budget_id);
    const budgetConceptHtml = associatedBudget 
      ? `<br><span style="font-size:0.75rem;color:var(--success-light)">📌 Presupuesto: ${associatedBudget.concept}</span>` 
      : "";
    const commentsHtml = formatCommentsHtml(tx);

    const origenBadge = origenBadgeHtml(tx.rawTx ? Object.assign({}, tx.rawTx, { partner: tx.partner }) : tx);

    // Fila Desktop
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td>${dateFormatted}</td>
      <td>${origenBadge}</td>
      <td>${tx.provider ? `<strong>${tx.provider}</strong>` : `<span class="text-muted">-</span>`}</td>
      <td>${tx.concept}${budgetConceptHtml}${commentsHtml}</td>
      <td><span class="widget-pill btn-secondary" style="padding:4px 8px;font-size:0.75rem;" title="${tx.phase || ''}">${tx.phase ? tx.phase.split(':')[0] : 'General'}</span></td>
      <td class="cell-amount text-primary" style="font-weight:600">
        ${formatCurrency(amount, tx.currency)}
      </td>
      <td class="cell-amount" style="font-weight:600; color:#34d399">
        ${tx.currency === "ARS" 
          ? formatCurrency(amount / rateUsed, "USD")
          : formatCurrency(amount, "USD")}
        <div style="font-size:0.7rem;color:var(--text-muted);font-weight:normal;margin-top:2px;">equiv. USD hist.</div>
      </td>
      ${window.AppStorage.isAdmin() ? `
        <td style="text-align:right">
          <button class="btn btn-secondary btn-small" onclick="editTransaction('${tx.id}')">Editar</button>
          <button class="btn btn-danger btn-small" onclick="deleteTransaction('${tx.id}')" style="margin-left:4px">X</button>
        </td>
      ` : ""}
    `;
    tableBody.appendChild(tr);

    // Tarjeta Móvil
    const mobileCard = document.createElement("div");
    mobileCard.className = "mobile-tx-card";
    mobileCard.innerHTML = `
      <div class="mobile-tx-header">
        <div>${origenBadge}</div>
        <span class="mobile-tx-amount currency-${tx.currency.toLowerCase()}">
          ${formatCurrency(amount, tx.currency)}
        </span>
      </div>
      <div class="mobile-tx-concept" style="margin-top:6px;">
        <div style="font-weight:600; color:var(--text-main);">${tx.concept}</div>
        ${commentsHtml}
        ${tx.provider ? `<div style="font-size:0.8rem;color:var(--text-muted);margin-top:2px;">Proveedor: <strong>${tx.provider}</strong></div>` : ''}
        ${tx.phase ? `<div style="font-size:0.75rem;color:var(--text-muted);margin-top:2px;">🏷️ Categoría: ${tx.phase}</div>` : ''}
        ${associatedBudget ? `<div style="font-size:0.75rem;color:var(--success-light);margin-top:2px;">📌 Presupuesto: ${associatedBudget.concept}</div>` : ""}
      </div>
      <div class="mobile-tx-footer" style="display:flex; justify-content:space-between; align-items:center; margin-top:8px; border-top:1px solid rgba(255,255,255,0.04); padding-top:8px; font-size:0.8rem; color:var(--text-muted);">
        <span>Fecha: ${dateFormatted}</span>
        <span>Equiv: <strong>${tx.currency === 'ARS' ? formatCurrency(amount / rateUsed, "USD") : formatCurrency(amount, "USD")}</strong></span>
      </div>
      ${window.AppStorage.isAdmin() ? `
        <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:5px;border-top:1px solid rgba(255,255,255,0.04);padding-top:8px;">
          <button class="btn btn-secondary btn-small" onclick="editTransaction('${tx.id}')">Editar</button>
          <button class="btn btn-danger btn-small" onclick="deleteTransaction('${tx.id}')">Borrar</button>
        </div>
      ` : ""}
    `;
    mobileList.appendChild(mobileCard);
  });
}

// 6c. RENDERIZAR RESUMEN DE CUENTA — LIBRO DIARIO DE CAJA (DEBE, HABER, SALDO)
function renderResumenCuenta() {
  const filterTipoElem = document.getElementById("filter-resumen-tipo");
  const filterTipo = filterTipoElem ? filterTipoElem.value : "";
  const filterOrigenElem = document.getElementById("filter-resumen-origen");
  const filterOrigen = filterOrigenElem ? filterOrigenElem.value : "";
  const tableBody = document.getElementById("resumen-table-body");
  const mobileList = document.getElementById("mobile-resumen-list");

  if (!tableBody || !mobileList) return;
  tableBody.innerHTML = "";
  mobileList.innerHTML = "";

  const rateToday = state.dolarBlue.promedio || 1545;

  // 1. Ordenar cronológicamente ASC (más antiguo primero) para calcular el saldo acumulado real
  const chronological = [...state.transactions].sort((a, b) => {
    const timeA = new Date(a.date).getTime() || 0;
    const timeB = new Date(b.date).getTime() || 0;
    if (timeA !== timeB) return timeA - timeB;
    return (a._idx ?? 0) - (b._idx ?? 0);
  });

  let runningBalanceARS = 0;
  let totalIngresosARS = 0;
  let totalEgresosARS = 0;

  // Generar partidas contables de Libro Diario
  const ledgerEntries = [];

  chronological.forEach(tx => {
    const amt = parseFloat(tx.amount);
    const rate = parseFloat(tx.rate || 1);
    const rateUsed = rate > 1 ? rate : rateToday;
    const arsVal = tx.currency === 'USD' ? amt * rateUsed : amt;

    const isCreditSource = (tx.partner === SOCIEDAD || tx.partner === BBVA);
    const isPartnerSource = PARTNERS.includes(tx.partner);
    const isExpense = isExpenseTransaction(tx);

    // Caso A: Ingreso de Crédito Bancario a la Sociedad (no es gasto)
    if (isCreditSource && !isExpense) {
      runningBalanceARS += arsVal;
      totalIngresosARS += arsVal;
      ledgerEntries.push({
        id: tx.id,
        date: tx.date,
        partner: tx.partner,
        concept: tx.concept || "Ingreso Crédito Sociedad",
        provider: "",
        comments: tx.comments || "",
        ingreso: arsVal,
        egreso: 0,
        runningBalanceARS,
        type: "ingreso",
        rawTx: tx
      });
    }
    // Caso B: Pago/Gasto con dinero del Crédito
    else if (isCreditSource && isExpense) {
      runningBalanceARS -= arsVal;
      totalEgresosARS += arsVal;
      ledgerEntries.push({
        id: tx.id,
        date: tx.date,
        partner: tx.partner,
        concept: tx.concept,
        provider: tx.provider,
        budget_id: tx.budget_id,
        phase: tx.phase,
        comments: tx.comments || "",
        ingreso: 0,
        egreso: arsVal,
        runningBalanceARS,
        type: "egreso",
        rawTx: tx
      });
    }
    // Caso C: Aporte de Socio humano (Franco, David, Gabriel, Sandra)
    else if (isPartnerSource) {
      // 1. Entrada de Capital del Socio a la Sociedad (+ Ingreso)
      runningBalanceARS += arsVal;
      totalIngresosARS += arsVal;
      ledgerEntries.push({
        id: `${tx.id}_ingreso`,
        date: tx.date,
        partner: tx.partner,
        concept: `Aporte de Capital de ${tx.partner} (${tx.concept})`,
        provider: "",
        comments: tx.comments || "",
        ingreso: arsVal,
        egreso: 0,
        runningBalanceARS,
        type: "ingreso",
        rawTx: tx
      });

      // 2. Si el aporte se usó directamente para pagar un gasto (- Egreso a Proveedor)
      if (isExpense) {
        runningBalanceARS -= arsVal;
        totalEgresosARS += arsVal;
        ledgerEntries.push({
          id: `${tx.id}_egreso`,
          date: tx.date,
          partner: tx.partner,
          concept: `Pago a Proveedor: ${tx.concept}`,
          provider: tx.provider,
          budget_id: tx.budget_id,
          phase: tx.phase,
          comments: tx.comments || "",
          ingreso: 0,
          egreso: arsVal,
          runningBalanceARS,
          type: "egreso",
          rawTx: tx
        });
      }
    }
  });

  // Actualizar tarjetas KPI globales del resumen
  const totalIngElem = document.getElementById("resumen-total-ingresos");
  if (totalIngElem) totalIngElem.textContent = `$ ${formatNumber(Math.round(totalIngresosARS))} ARS`;

  const totalEgElem = document.getElementById("resumen-total-egresos");
  if (totalEgElem) totalEgElem.textContent = `$ ${formatNumber(Math.round(totalEgresosARS))} ARS`;

  const saldoElem = document.getElementById("resumen-saldo-caja");
  if (saldoElem) saldoElem.textContent = `$ ${formatNumber(Math.round(runningBalanceARS))} ARS`;

  // 2. Filtrar y ordenar DESC (más reciente arriba) para mostrar en pantalla
  const filtered = ledgerEntries.filter(entry => {
    if (filterOrigen && entry.partner !== filterOrigen) return false;
    if (filterTipo === "ingreso" && entry.type !== "ingreso") return false;
    if (filterTipo === "egreso" && entry.type !== "egreso") return false;
    if (state.searchQuery) {
      const searchTarget = `${entry.partner} ${entry.concept} ${entry.provider || ''} ${entry.comments || ''} ${entry.ingreso} ${entry.egreso}`;
      return matchesSearch(searchTarget, state.searchQuery);
    }
    return true;
  }).sort((a, b) => {
    const timeA = new Date(a.date).getTime() || 0;
    const timeB = new Date(b.date).getTime() || 0;
    if (timeB !== timeA) return timeB - timeA;
    return 0;
  });

  if (filtered.length === 0) {
    tableBody.innerHTML = `<tr><td colspan="7" style="text-align:center;color:var(--text-muted);padding:30px;">No hay movimientos registrados en la cuenta.</td></tr>`;
    mobileList.innerHTML = `<div style="text-align:center;color:var(--text-muted);padding:30px 10px;font-size:0.9rem;">Sin movimientos.</div>`;
    return;
  }

  filtered.forEach(tx => {
    const dateFormatted = formatDate(tx.date);
    const associatedBudget = state.budgets.find(b => b.id === tx.budget_id);
    const budgetConceptHtml = associatedBudget 
      ? `<br><span style="font-size:0.75rem;color:var(--success-light)">📌 Presupuesto: ${associatedBudget.concept}</span>` 
      : "";
    const commentsHtml = formatCommentsHtml(tx);

    const origenBadge = origenBadgeHtml(tx.rawTx ? Object.assign({}, tx.rawTx, { partner: tx.partner }) : tx);

    const ingresoHtml = tx.ingreso > 0
      ? `<span style="color:#10b981; font-weight:700;">+ $ ${formatNumber(Math.round(tx.ingreso))}</span>`
      : `<span style="color:var(--text-muted);">-</span>`;

    const egresoHtml = tx.egreso > 0
      ? `<span style="color:#ef4444; font-weight:700;">- $ ${formatNumber(Math.round(tx.egreso))}</span>`
      : `<span style="color:var(--text-muted);">-</span>`;

    const saldoHtml = `<span style="color:var(--primary-light); font-weight:700;">$ ${formatNumber(Math.round(tx.runningBalanceARS))}</span>`;

    // Fila Desktop
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td>${dateFormatted}</td>
      <td>${origenBadge}</td>
      <td>${tx.concept}${tx.provider ? ` (Prov: <strong>${tx.provider}</strong>)` : ''}${budgetConceptHtml}${commentsHtml}</td>
      <td style="text-align:right">${ingresoHtml}</td>
      <td style="text-align:right">${egresoHtml}</td>
      <td style="text-align:right">${saldoHtml}</td>
      ${window.AppStorage.isAdmin() ? `
        <td style="text-align:right">
          <button class="btn btn-secondary btn-small" onclick="editTransaction('${tx.rawTx ? tx.rawTx.id : tx.id}')">Editar</button>
          <button class="btn btn-danger btn-small" onclick="deleteTransaction('${tx.rawTx ? tx.rawTx.id : tx.id}')" style="margin-left:4px">X</button>
        </td>
      ` : ""}
    `;
    tableBody.appendChild(tr);

    // Tarjeta Móvil
    const mobileCard = document.createElement("div");
    mobileCard.className = "mobile-tx-card";
    mobileCard.innerHTML = `
      <div class="mobile-tx-header">
        <div>${origenBadge}</div>
        <span class="mobile-tx-amount" style="color:${tx.egreso > 0 ? '#ef4444' : '#10b981'}; font-weight:700;">
          ${tx.egreso > 0 ? '-' : '+'} $ ${formatNumber(Math.round(tx.egreso > 0 ? tx.egreso : tx.ingreso))}
        </span>
      </div>
      <div class="mobile-tx-concept" style="margin-top:6px;">
        <div style="font-weight:600; color:var(--text-main);">${tx.concept}</div>
        ${commentsHtml}
        ${tx.provider ? `<div style="font-size:0.8rem;color:var(--text-muted);margin-top:2px;">Proveedor: <strong>${tx.provider}</strong></div>` : ''}
      </div>
      <div class="mobile-tx-footer" style="display:flex; justify-content:space-between; align-items:center; margin-top:8px; border-top:1px solid rgba(255,255,255,0.04); padding-top:8px; font-size:0.8rem; color:var(--text-muted);">
        <span>Fecha: ${dateFormatted}</span>
        <span>Saldo en Caja: <strong style="color:var(--primary-light);">$ ${formatNumber(Math.round(tx.runningBalanceARS))}</strong></span>
      </div>
      ${window.AppStorage.isAdmin() ? `
        <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:5px;border-top:1px solid rgba(255,255,255,0.04);padding-top:8px;">
          <button class="btn btn-secondary btn-small" onclick="editTransaction('${tx.rawTx ? tx.rawTx.id : tx.id}')">Editar</button>
          <button class="btn btn-danger btn-small" onclick="deleteTransaction('${tx.rawTx ? tx.rawTx.id : tx.id}')">Borrar</button>
        </div>
      ` : ""}
    `;
    mobileList.appendChild(mobileCard);
  });
}

// 6. RENDERIZAR TABLA E HISTORIAL DE MOVIMIENTOS
function renderTransactions() {
  const filterSocio = document.getElementById("filter-socio").value;
  const filterMoneda = document.getElementById("filter-moneda").value;
  const filterFase = document.getElementById("filter-fase").value;
  
  const tableBody = document.getElementById("history-table-body");
  const mobileList = document.getElementById("mobile-history-list");
  
  tableBody.innerHTML = "";
  mobileList.innerHTML = "";

  const filtered = state.transactions.filter(tx => {
    if (filterSocio && tx.partner !== filterSocio) return false;
    if (filterMoneda && tx.currency !== filterMoneda) return false;
    if (filterFase && tx.phase !== filterFase) return false;
    
    // Filtro del buscador global
    if (state.searchQuery) {
      const searchTarget = `${tx.partner} ${tx.concept} ${tx.provider || ''} ${tx.phase} ${tx.comments || ''} ${tx.currency} ${tx.amount}`;
      return matchesSearch(searchTarget, state.searchQuery);
    }

    return true;
  }).sort((a, b) => {
    const timeA = new Date(a.date).getTime() || 0;
    const timeB = new Date(b.date).getTime() || 0;
    if (timeB !== timeA) return timeB - timeA; // Fecha más reciente primero
    return (b._idx ?? 0) - (a._idx ?? 0); // Si es la misma fecha, el más reciente cargado va arriba
  });

  if (filtered.length === 0) {
    const noRecordsHtml = `<tr><td colspan="9" style="text-align:center;color:var(--text-muted);padding:30px;">No se encontraron registros de aportes.</td></tr>`;
    tableBody.innerHTML = noRecordsHtml;
    mobileList.innerHTML = `<div style="text-align:center;color:var(--text-muted);padding:30px 10px;font-size:0.9rem;">No hay registros.</div>`;
    return;
  }

  const rateToday = state.dolarBlue.promedio || 1545;

  filtered.forEach(tx => {
    const amount = parseFloat(tx.amount);
    const rate = parseFloat(tx.rate || 1);
    const dateFormatted = formatDate(tx.date);
    
    // Buscar si está asociado a un presupuesto
    const associatedBudget = state.budgets.find(b => b.id === tx.budget_id);
    const budgetConceptHtml = associatedBudget 
      ? `<br><span style="font-size:0.75rem;color:var(--success-light)">📌 Presupuesto: ${associatedBudget.concept}</span>` 
      : "";
    const commentsHtml = formatCommentsHtml(tx);
    const phaseShort = tx.phase ? tx.phase.split(':')[0] : 'General';

    // Fila de Tabla (Desktop)
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td>${dateFormatted}</td>
      <td><strong>${tx.partner}</strong></td>
      <td><span class="widget-pill btn-secondary" style="padding:4px 8px;font-size:0.75rem;" title="${tx.phase || ''}">${phaseShort}</span></td>
      <td>${tx.concept}${budgetConceptHtml}${commentsHtml}</td>
      <td>${tx.provider ? `<strong>${tx.provider}</strong>` : `<span class="text-muted">-</span>`}</td>
      <td class="cell-amount ${tx.currency === "USD" ? "text-success" : "text-primary"}" style="font-weight:600">
        ${formatCurrency(amount, tx.currency)}
      </td>
      <td>$${formatNumber(rate > 1 ? rate : rateToday)}</td>
      <td class="cell-amount" style="font-weight:600; color: ${tx.currency === "USD" ? '#34d399' : 'var(--success-light)'}">
        ${tx.currency === "ARS" 
          ? formatCurrency(amount / rate, "USD")
          : formatCurrency(amount * (rate > 1 ? rate : rateToday), "ARS")}
        <div style="font-size:0.7rem;color:var(--text-muted);font-weight:normal;margin-top:2px;">${tx.currency === 'ARS' ? 'equiv. USD hist.' : 'equiv. ARS hist.'}</div>
      </td>
      ${window.AppStorage.isAdmin() ? `
        <td style="text-align:right">
          <button class="btn btn-secondary btn-small" onclick="editTransaction('${tx.id}')">Editar</button>
          <button class="btn btn-danger btn-small" onclick="deleteTransaction('${tx.id}')" style="margin-left:4px">X</button>
        </td>
      ` : ""}
    `;
    tableBody.appendChild(tr);

    // Tarjeta (Móvil)
    const mobileCard = document.createElement("div");
    mobileCard.className = "mobile-tx-card";
    mobileCard.innerHTML = `
      <div class="mobile-tx-header">
        <span class="mobile-tx-partner">${tx.partner}</span>
        <span class="mobile-tx-amount currency-${tx.currency.toLowerCase()}">
          ${formatCurrency(amount, tx.currency)}
        </span>
      </div>
      <div class="mobile-tx-concept">
        <strong>${phaseShort}:</strong> ${tx.concept}
        ${commentsHtml}
        ${tx.provider ? `<div style="font-size:0.8rem;color:var(--text-muted);margin-top:2px;">Proveedor: <strong>${tx.provider}</strong></div>` : ''}
        ${associatedBudget ? `<div style="font-size:0.75rem;color:var(--success-light);margin-top:2px;">📌 Relativo a: ${associatedBudget.concept}</div>` : ""}
      </div>
      <div class="mobile-tx-footer" style="display:flex; flex-direction:column; gap:4px; margin-top:8px; border-top:1px solid rgba(255,255,255,0.04); padding-top:8px; font-size:0.8rem; color:var(--text-muted);">
        <div style="display:flex; justify-content:space-between;">
          <span>Fecha: ${dateFormatted}</span>
          <span>Dólar: <strong>$${formatNumber(rate > 1 ? rate : rateToday)}</strong></span>
        </div>
        <div style="display:flex; justify-content:space-between;">
          <span>${tx.currency === 'ARS' ? 'Equiv. USD:' : 'Equiv. ARS:'} <strong style="color: ${tx.currency === "USD" ? '#34d399' : 'var(--success-light)'}">
            ${tx.currency === "ARS" 
              ? formatCurrency(amount / rate, "USD") 
              : formatCurrency(amount * (rate > 1 ? rate : rateToday), "ARS")}
          </strong></span>
        </div>
      </div>
      ${window.AppStorage.isAdmin() ? `
        <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:5px;border-top:1px solid rgba(255,255,255,0.04);padding-top:8px;">
          <button class="btn btn-secondary btn-small" onclick="editTransaction('${tx.id}')">Editar</button>
          <button class="btn btn-danger btn-small" onclick="deleteTransaction('${tx.id}')">Borrar</button>
        </div>
      ` : ""}
    `;
    mobileList.appendChild(mobileCard);
  });
}

// 7. CALCULAR Y RENDERIZAR DASHBOARD DE PRESUPUESTOS (100% BASE PESOS ARS)
function calculateAndRenderBudgetDashboard() {
  let totalBudgetARS = 0;
  let totalSpentARS = 0;

  const rateToday = state.dolarBlue.promedio || 1545;

  // 1. Sumar presupuestos en ARS (si está en USD se convierte a ARS con rateToday)
  state.budgets.forEach(b => {
    const amt = parseFloat(b.amount);
    if (b.currency === "ARS") {
      totalBudgetARS += amt;
    } else {
      totalBudgetARS += (amt * rateToday);
    }
  });

  // 2. Sumar aportes vinculados a presupuestos en ARS
  state.transactions.forEach(tx => {
    if (tx.budget_id) {
      const amt = parseFloat(tx.amount);
      const rate = parseFloat(tx.rate || 1);
      if (tx.currency === "ARS") {
        totalSpentARS += amt;
      } else {
        const txRate = rate > 1 ? rate : rateToday;
        totalSpentARS += (amt * txRate);
      }
    }
  });

  const pendingARS = Math.max(totalBudgetARS - totalSpentARS, 0);
  const deviationARS = totalSpentARS - totalBudgetARS;
  const targetBudgetARS = state.targetBudget || 300000000;
  const unallocatedARS = Math.max(targetBudgetARS - totalBudgetARS, 0);

  // Actualizar UI en Pesos ARS
  const totalElem = document.getElementById("budget-total-ars") || document.getElementById("budget-total-usd");
  if (totalElem) totalElem.textContent = formatCurrency(totalBudgetARS, "ARS");

  const spentElem = document.getElementById("budget-spent-ars") || document.getElementById("budget-spent-usd");
  if (spentElem) spentElem.textContent = formatCurrency(totalSpentARS, "ARS");

  const pendingElem = document.getElementById("budget-pending-ars") || document.getElementById("budget-pending-usd");
  if (pendingElem) pendingElem.textContent = formatCurrency(pendingARS, "ARS");

  const unallocatedElem = document.getElementById("budget-unallocated-ars") || document.getElementById("budget-unallocated-usd");
  if (unallocatedElem) unallocatedElem.textContent = formatCurrency(unallocatedARS, "ARS");
  
  const devElement = document.getElementById("budget-deviation-ars") || document.getElementById("budget-deviation-usd");
  if (devElement) {
    if (deviationARS > 0) {
      devElement.className = "sub-stat-val text-danger";
      devElement.textContent = `+${formatCurrency(deviationARS, "ARS")} (Excedido)`;
    } else if (deviationARS < 0) {
      devElement.className = "sub-stat-val text-success";
      devElement.textContent = `-${formatCurrency(Math.abs(deviationARS), "ARS")} (Bajo Estimado)`;
    } else {
      devElement.className = "sub-stat-val text-muted";
      devElement.textContent = `$ 0 ARS (Equilibrado)`;
    }
  }

  // Barra de progreso del presupuesto financiado
  const progressPercent = totalBudgetARS > 0 
    ? Math.min((totalSpentARS / totalBudgetARS) * 100, 100).toFixed(1) 
    : 0;
  const fillElem = document.getElementById("budget-progress-fill");
  if (fillElem) fillElem.style.width = `${progressPercent}%`;
}

// 8. RENDERIZAR TABLA E HISTORIAL DE PRESUPUESTOS (TAB 2)
function renderBudgets() {
  const filterFase = document.getElementById("filter-budget-fase").value;
  const tableBody = document.getElementById("budget-table-body");
  const mobileList = document.getElementById("mobile-budget-list");

  tableBody.innerHTML = "";
  mobileList.innerHTML = "";

  const PHASE_ORDER = [
    "Fase 1: Obra Civil y Estructuras",
    "Fase 2: Insonorización, Pisos y Climatización",
    "Fase 3: Equipamiento de Frío y Cocina",
    "Fase 4: Tecnología, Audio, Luces y POS",
    "Fase 5: Mobiliario, Ambientación y Apertura"
  ];

  const filtered = state.budgets.filter(b => {
    if (filterFase && b.phase !== filterFase) return false;
    
    // Filtro del buscador global
    if (state.searchQuery) {
      const searchTarget = `${b.concept} ${b.provider || ''} ${b.phase} ${b.currency} ${b.amount}`;
      return matchesSearch(searchTarget, state.searchQuery);
    }

    return true;
  }).sort((a, b) => {
    const getPhaseIndex = (p) => {
      if (!p) return 99;
      const idx = PHASE_ORDER.findIndex(o => p.startsWith(o.split(':')[0]));
      return idx === -1 ? 99 : idx;
    };
    const indexA = getPhaseIndex(a.phase);
    const indexB = getPhaseIndex(b.phase);
    
    if (indexA !== indexB) return indexA - indexB;
    return new Date(a.date) - new Date(b.date);
  });

  if (filtered.length === 0) {
    const noRecordsHtml = `<tr><td colspan="8" style="text-align:center;color:var(--text-muted);padding:30px;">No se encontraron ítems de presupuesto cargados.</td></tr>`;
    tableBody.innerHTML = noRecordsHtml;
    mobileList.innerHTML = `<div style="text-align:center;color:var(--text-muted);padding:30px 10px;font-size:0.9rem;">No hay presupuestos.</div>`;
    return;
  }

  const rateToday = state.dolarBlue.promedio || 1545;

  filtered.forEach(b => {
    const amount = parseFloat(b.amount);
    
    // Sumar aportes asociados convirtiendo al tipo de moneda del presupuesto
    let spentOriginal = 0;
    state.transactions.forEach(tx => {
      if (tx.budget_id === b.id) {
        const amt = parseFloat(tx.amount);
        const rate = parseFloat(tx.rate || 1);
        
        if (tx.currency === b.currency) {
          spentOriginal += amt;
        } else if (b.currency === "ARS" && tx.currency === "USD") {
          const txRate = rate > 1 ? rate : rateToday;
          spentOriginal += (amt * txRate); // Convertir USD aportados a pesos
        } else if (b.currency === "USD" && tx.currency === "ARS") {
          const txRate = rate > 1 ? rate : rateToday;
          spentOriginal += (amt / txRate); // Convertir ARS aportados a dólares
        }
      }
    });

    const remainingOriginal = amount - spentOriginal;
    const progressPercent = amount > 0 
      ? Math.min((spentOriginal / amount) * 100, 100).toFixed(1) 
      : 0;
    const dateFormatted = formatDate(b.date);

    // Determinar estilo de desviación en la moneda original del presupuesto
    let badgeHtml = "";
    const minThreshold = b.currency === "USD" ? 0.01 : 1;
    
    if (remainingOriginal < -minThreshold) {
      badgeHtml = `<span class="badge-desviacion overspent">Exceso +${formatCurrency(Math.abs(remainingOriginal), b.currency)}</span>`;
    } else if (remainingOriginal > minThreshold) {
      badgeHtml = `<span class="badge-desviacion text-muted">Faltan ${formatCurrency(remainingOriginal, b.currency)}</span>`;
    } else {
      badgeHtml = `<span class="badge-desviacion underspent">Completado</span>`;
    }

    // Fila de Tabla (Desktop)
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td><strong>${b.concept}</strong><br><span style="font-size:0.75rem;color:var(--text-muted)">Fecha: ${dateFormatted}</span></td>
      <td><span class="widget-pill btn-secondary" style="padding:4px 8px;font-size:0.75rem;">${b.phase.split(':')[0]}</span></td>
      <td>${renderProviderChips(b)}</td>
      <td style="font-weight:600">${formatCurrency(amount, b.currency)}</td>
      <td class="text-success" style="font-weight:600">${formatCurrency(spentOriginal, b.currency)}</td>
      <td>${badgeHtml}</td>
      <td>
        <div style="font-size:0.8rem;color:var(--text-muted);margin-bottom:3px">${progressPercent}%</div>
        <div class="progress-container" style="height: 5px; margin: 0; width: 100px;">
          <div class="progress-bar-fill" style="width: ${progressPercent}%; background: ${remainingOriginal <= 0 ? 'var(--success)' : 'var(--primary)'}"></div>
        </div>
      </td>
      <td style="text-align:right">
        <button class="btn btn-small" onclick="payBudgetItem('${b.id}')" style="background:var(--success); color:#fff; font-size:0.75rem; padding:4px 8px; font-weight:600;" title="Registrar Pago a Proveedor con Crédito o Aporte">💳 Cargar Pago</button>
        ${window.AppStorage.isAdmin() ? `
          <button class="btn btn-secondary btn-small" onclick="editBudget('${b.id}')" style="margin-left:4px">Editar</button>
          <button class="btn btn-danger btn-small" onclick="deleteBudget('${b.id}')" style="margin-left:4px">X</button>
        ` : ""}
      </td>
    `;
    tableBody.appendChild(tr);

    // Tarjeta (Móvil)
    const mobileCard = document.createElement("div");
    mobileCard.className = "mobile-tx-card";
    mobileCard.innerHTML = `
      <div class="mobile-tx-header">
        <span class="mobile-tx-partner">${b.concept}</span>
        <span class="mobile-tx-amount currency-usd">
          Pres: ${formatCurrency(amount, b.currency)}
        </span>
      </div>
      <div class="mobile-tx-concept">
        <strong>${b.phase.split(':')[0]}</strong>
        <div style="font-size:0.85rem;color:var(--text-muted);margin:4px 0;">Proveedores: ${renderProviderChips(b)}</div>
        <div style="margin-top: 5px; display:flex; justify-content:space-between; align-items:center;">
          <span>Financiado: <strong>${formatCurrency(spentOriginal, b.currency)}</strong> (${progressPercent}%)</span>
          ${badgeHtml}
        </div>
      </div>
      <div class="mobile-tx-footer" style="display:flex; justify-content:space-between; align-items:center; margin-top:8px; border-top:1px solid rgba(255,255,255,0.04); padding-top:8px;">
        <span>Fecha: ${dateFormatted}</span>
        <button class="btn btn-small" onclick="payBudgetItem('${b.id}')" style="background:var(--success); color:#fff; font-size:0.75rem; padding:4px 10px; font-weight:600;">💳 Cargar Pago</button>
      </div>
      ${window.AppStorage.isAdmin() ? `
        <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:5px;border-top:1px solid rgba(255,255,255,0.04);padding-top:8px;">
          <button class="btn btn-secondary btn-small" onclick="editBudget('${b.id}')">Editar</button>
          <button class="btn btn-danger btn-small" onclick="deleteBudget('${b.id}')">Borrar</button>
        </div>
      ` : ""}
    `;
    mobileList.appendChild(mobileCard);
  });
}

// Toggle de visibilidad de botones según la pestaña
function toggleTabButtons() {
  const btnAddTx = document.getElementById("btn-add-tx");
  const btnAddBudget = document.getElementById("btn-add-budget");
  const isAdmin = window.AppStorage.isAdmin();

  if (isAdmin) {
    if (state.activeTab === 'tab-presupuestos') {
      if (btnAddTx) btnAddTx.classList.add("hidden");
      if (btnAddBudget) btnAddBudget.classList.remove("hidden");
    } else {
      if (btnAddTx) btnAddTx.classList.remove("hidden");
      if (btnAddBudget) btnAddBudget.classList.add("hidden");
    }
  }
}

// ================= CHEQUES =================
function chequeHoyISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function chequeDiasHasta(fechaISO) {
  const [y, m, d] = fechaISO.split("-").map(Number);
  const [hy, hm, hd] = chequeHoyISO().split("-").map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(hy, hm - 1, hd)) / 86400000);
}

// Gastos (movimientos) con los que se cubrió un cheque; vacío si todavía no se cubrió
function chequeMovimientos(c) {
  if (!c) return [];
  const ids = (c.mov_ids && c.mov_ids.length) ? c.mov_ids : (c.mov_id ? [c.mov_id] : []);
  return ids.map(id => state.transactions.find(t => t.id === id)).filter(Boolean);
}
function chequeMovimiento(c) {
  return chequeMovimientos(c)[0] || null;
}
const CHEQUE_ORIGENES = [
  ["Franco", "👤 Franco"], ["David", "👤 David"], ["Gabriel", "👤 Gabriel"], ["Sandra", "👤 Sandra"],
  [SOCIEDAD, "🏛️ Crédito Sociedad"], [BBVA, "🏦 Crédito BBVA"]
];

function renderCheques() {
  const list = document.getElementById("cheques-list");
  if (!list) return;
  const cheques = (state.cheques || []).slice().sort((a, b) => a.fecha_pago.localeCompare(b.fecha_pago));
  const isAdmin = window.AppStorage.isAdmin();
  const btnAdd = document.getElementById("btn-add-cheque");
  if (btnAdd) btnAdd.classList.toggle("hidden", !isAdmin);

  let pendiente = 0, nPend = 0, urgente = 0, nUrg = 0, cubierto = 0, nCub = 0, total = 0;
  cheques.forEach(c => {
    total += c.importe;
    if (chequeMovimiento(c)) { cubierto += c.importe; nCub++; return; }
    pendiente += c.importe; nPend++;
    if (chequeDiasHasta(c.fecha_pago) <= 7) { urgente += c.importe; nUrg++; }
  });
  const fmt = v => `$ ${formatNumber(Math.round(v))}`;
  const plural = (n, s) => `${n} ${s}${n === 1 ? "" : "s"}`;
  const setTxt = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  setTxt("cheques-pendiente", fmt(pendiente));
  setTxt("cheques-pendiente-n", plural(nPend, "cheque"));
  setTxt("cheques-semana", fmt(urgente));
  setTxt("cheques-semana-n", plural(nUrg, "cheque"));
  setTxt("cheques-cubierto", fmt(cubierto));
  setTxt("cheques-cubierto-n", plural(nCub, "cheque"));
  setTxt("cheques-total", fmt(total));
  setTxt("cheques-total-n", plural(cheques.length, "cheque"));

  const filtro = document.getElementById("filter-cheques-estado")?.value || "";
  const visibles = cheques.filter(c => {
    const cub = !!chequeMovimiento(c);
    if (filtro === "pendiente" && cub) return false;
    if (filtro === "cubierto" && !cub) return false;
    if (state.searchQuery) {
      return matchesSearch(`${c.destinatario} ${c.nota} ${c.importe}`, state.searchQuery);
    }
    return true;
  });

  if (visibles.length === 0) {
    list.innerHTML = `<div style="text-align:center; color:var(--text-muted); padding:30px 10px; font-size:0.9rem;">${cheques.length ? "No hay cheques con ese filtro." : "Todavía no se cargó ningún cheque."}</div>`;
    return;
  }

  list.innerHTML = visibles.map(c => {
    const mov = chequeMovimiento(c);
    const dias = chequeDiasHasta(c.fecha_pago);
    let estado;
    if (mov) estado = `<span style="background:rgba(16,185,129,0.15); color:#34d399; padding:2px 8px; border-radius:12px; font-size:0.75rem; font-weight:600;">🟢 Cubierto el ${formatDate(mov.date)}</span>`;
    else if (dias < 0) estado = `<span style="background:rgba(239,68,68,0.18); color:#f87171; padding:2px 8px; border-radius:12px; font-size:0.75rem; font-weight:600;">⚠ Venció hace ${-dias} día${dias === -1 ? "" : "s"} sin cubrir</span>`;
    else if (dias === 0) estado = `<span style="background:rgba(239,68,68,0.18); color:#f87171; padding:2px 8px; border-radius:12px; font-size:0.75rem; font-weight:600;">⚠ Se paga hoy</span>`;
    else if (dias <= 7) estado = `<span style="background:rgba(239,68,68,0.12); color:#fca5a5; padding:2px 8px; border-radius:12px; font-size:0.75rem; font-weight:600;">📅 Faltan ${dias} día${dias === 1 ? "" : "s"}</span>`;
    else estado = `<span style="background:rgba(234,179,8,0.12); color:#facc15; padding:2px 8px; border-radius:12px; font-size:0.75rem; font-weight:600;">⏳ Faltan ${dias} días</span>`;
    const acciones = isAdmin
      ? `<div style="display:flex; gap:6px; flex-wrap:wrap;">${mov
          ? `<button class="btn btn-secondary btn-small" onclick="descubrirCheque('${c.id}')">Desmarcar</button>`
          : `<button class="btn btn-small" onclick="openCubrirModal('${c.id}')">💵 Marcar cubierto</button>`}<button class="btn btn-secondary btn-small" onclick="editCheque('${c.id}')">Editar</button><button class="btn btn-danger btn-small" onclick="deleteCheque('${c.id}')">Borrar</button></div>`
      : "";
    return `
      <div class="mobile-tx-card" style="display:flex; flex-direction:row; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:10px;">
        <div style="min-width:180px; flex:1;">
          <div style="font-weight:700; font-size:1rem;">${escapeAttr(c.destinatario)}</div>
          <div style="font-size:0.8rem; color:var(--text-muted); margin-top:2px;">Emitido ${formatDate(c.fecha_emision)} · Se paga <strong style="color:var(--text-main);">${formatDate(c.fecha_pago)}</strong></div>
          ${mov ? `<div style="font-size:0.8rem; margin-top:4px; display:flex; flex-wrap:wrap; gap:4px; align-items:center;">Pagado con ${chequeMovimientos(c).map(m => `${origenBadgeHtml(m)}${chequeMovimientos(c).length > 1 ? ` <span style="color:var(--text-muted);">$ ${formatNumber(Math.round(m.amount))}</span>` : ""}`).join(" ")}</div>` : ""}
          ${c.nota ? `<div style="font-size:0.78rem; color:var(--text-muted); font-style:italic; margin-top:2px;">💬 ${escapeAttr(c.nota)}</div>` : ""}
        </div>
        <div style="display:flex; flex-direction:column; align-items:flex-end; gap:6px;">
          <div style="font-weight:800; font-size:1.1rem; font-family:'Outfit',sans-serif;">${fmt(c.importe)}</div>
          ${estado}
        </div>
        ${acciones}
      </div>`;
  }).join("");
}

window.openCubrirModal = function(id) {
  if (!window.AppStorage.isAdmin()) return;
  const c = (state.cheques || []).find(x => x.id === id);
  if (!c) return;
  document.getElementById("cb-id").value = c.id;
  document.getElementById("cb-resumen").innerHTML = `Cheque a <strong style="color:var(--text-main);">${escapeAttr(c.destinatario)}</strong> por <strong style="color:var(--text-main);">$ ${formatNumber(Math.round(c.importe))}</strong>`;
  document.getElementById("cb-reparto").innerHTML = CHEQUE_ORIGENES.map(([val, label]) => `
    <div style="display:flex; gap:8px; align-items:center;">
      <button type="button" class="btn btn-secondary btn-small cb-fill" data-origen="${escapeAttr(val)}" style="flex:0 0 150px; justify-content:flex-start;">${label}</button>
      <input type="number" class="text-input cb-monto" data-origen="${escapeAttr(val)}" min="0" step="any" placeholder="$ 0" style="flex:1; min-width:0;">
    </div>`).join("");
  document.getElementById("cb-reparto").dataset.total = c.importe;
  actualizarRepartoCheque();
  const hoy = chequeHoyISO();
  document.getElementById("cb-fecha").value = c.fecha_pago <= hoy ? c.fecha_pago : hoy;
  document.getElementById("cb-rate").value = state.dolarBlue.promedio ? Math.round(state.dolarBlue.promedio) : "";
  openModal("modal-cubrir");
};

function repartoCheque() {
  return Array.from(document.querySelectorAll("#cb-reparto .cb-monto"))
    .map(i => [i.dataset.origen, parseFloat(i.value) || 0])
    .filter(([, m]) => m > 0);
}

function actualizarRepartoCheque() {
  const total = parseFloat(document.getElementById("cb-reparto").dataset.total) || 0;
  const asignado = repartoCheque().reduce((s, [, m]) => s + m, 0);
  const falta = Math.round((total - asignado) * 100) / 100;
  const el = document.getElementById("cb-asignado");
  if (Math.abs(falta) < 0.01) { el.style.color = "#34d399"; el.textContent = `✅ Asignado $ ${formatNumber(Math.round(asignado))} de $ ${formatNumber(Math.round(total))}`; }
  else if (falta > 0) { el.style.color = "#facc15"; el.textContent = `Asignado $ ${formatNumber(Math.round(asignado))} de $ ${formatNumber(Math.round(total))} · Falta $ ${formatNumber(falta)}`; }
  else { el.style.color = "#f87171"; el.textContent = `Asignado $ ${formatNumber(Math.round(asignado))} · Te pasaste $ ${formatNumber(-falta)}`; }
}

function initRepartoCheque() {
  const cont = document.getElementById("cb-reparto");
  if (!cont) return;
  cont.addEventListener("input", actualizarRepartoCheque);
  cont.addEventListener("click", e => {
    const b = e.target.closest(".cb-fill");
    if (!b) return;
    const input = cont.querySelector(`.cb-monto[data-origen="${CSS.escape(b.dataset.origen)}"]`);
    const total = parseFloat(cont.dataset.total) || 0;
    const otros = repartoCheque().filter(([o]) => o !== b.dataset.origen).reduce((s, [, m]) => s + m, 0);
    const resto = Math.round((total - otros) * 100) / 100;
    input.value = resto > 0 ? resto : "";
    actualizarRepartoCheque();
  });
  document.getElementById("cb-iguales").addEventListener("click", () => {
    const total = parseFloat(cont.dataset.total) || 0;
    const inputs = Array.from(cont.querySelectorAll(".cb-monto")).filter(i => PARTNERS.includes(i.dataset.origen));
    let marcados = inputs.filter(i => (parseFloat(i.value) || 0) > 0);
    if (marcados.length === 0) marcados = inputs;
    cont.querySelectorAll(".cb-monto").forEach(i => { i.value = ""; });
    const parte = Math.floor((total / marcados.length) * 100) / 100;
    marcados.forEach((i, k) => {
      i.value = k === marcados.length - 1 ? Math.round((total - parte * (marcados.length - 1)) * 100) / 100 : parte;
    });
    actualizarRepartoCheque();
  });
  document.getElementById("cb-limpiar").addEventListener("click", () => {
    cont.querySelectorAll(".cb-monto").forEach(i => { i.value = ""; });
    actualizarRepartoCheque();
  });
}

async function cubrirCheque(event) {
  event.preventDefault();
  if (!window.AppStorage.isAdmin()) return alert("No tienes permisos de administrador.");
  const c = (state.cheques || []).find(x => x.id === document.getElementById("cb-id").value);
  if (!c) return;
  if (chequeMovimiento(c)) return alert("Este cheque ya figura cubierto.");
  const reparto = repartoCheque();
  const date = document.getElementById("cb-fecha").value;
  const rate = parseFloat(document.getElementById("cb-rate").value);
  if (reparto.length === 0) return alert("Poné cuánto puso cada uno.");
  const asignado = reparto.reduce((s, [, m]) => s + m, 0);
  if (Math.abs(asignado - c.importe) >= 0.01) {
    return alert(`Lo repartido ($ ${formatNumber(asignado)}) tiene que dar igual al importe del cheque ($ ${formatNumber(c.importe)}).`);
  }
  if (!date) return alert("Completá la fecha.");
  if (!rate || rate <= 0) return alert("Ingresá la cotización del dólar.");

  const btn = document.getElementById("cb-submit-btn");
  btn.classList.add("loading");
  const creados = [];
  try {
    for (const [origen, monto] of reparto) {
      const movId = crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).substring(2, 11);
      await window.AppStorage.addTransaction({
        id: movId,
        partner: origen,
        currency: "ARS",
        amount: monto,
        rate,
        concept: `Cheque a ${c.destinatario}`,
        provider: c.destinatario,
        phase: "General",
        comments: `Cobertura de cheque de $ ${formatNumber(c.importe)} (emitido ${formatDate(c.fecha_emision)}, pago ${formatDate(c.fecha_pago)})${c.nota ? " · " + c.nota : ""}`,
        is_expense: true,
        date,
        budget_id: null
      });
      creados.push(movId);
    }
    await window.AppStorage.setChequeCobertura(c.id, creados);
    closeModal("modal-cubrir");
    await loadState();
  } catch (e) {
    // Si algo falló a mitad de camino, deshacer los gastos ya creados para no dejar nada suelto
    for (const id of creados) { try { await window.AppStorage.deleteTransaction(id); } catch (_) {} }
    alert(e.message);
    await loadState();
  } finally {
    btn.classList.remove("loading");
  }
}

window.descubrirCheque = async function(id) {
  if (!window.AppStorage.isAdmin()) return;
  const c = (state.cheques || []).find(x => x.id === id);
  const movs = chequeMovimientos(c);
  if (!movs.length) return;
  if (!confirm(`¿Desmarcar el cheque a ${c.destinatario}? Se quita${movs.length > 1 ? `n los ${movs.length} gastos` : " el gasto"} de $ ${formatNumber(Math.round(c.importe))} de Movimientos y la plata vuelve a su caja.`)) return;
  try {
    await window.AppStorage.setChequeCobertura(c.id, []);
    for (const m of movs) await window.AppStorage.deleteTransaction(m.id);
    await loadState();
  } catch (e) {
    alert(e.message);
    await loadState();
  }
};

function openChequeModal(c) {
  document.getElementById("modal-cheque-title").textContent = c ? "Editar Cheque" : "Nuevo Cheque";
  document.getElementById("ch-id").value = c ? c.id : "";
  document.getElementById("ch-importe").value = c ? c.importe : "";
  document.getElementById("ch-emision").value = c ? c.fecha_emision : chequeHoyISO();
  document.getElementById("ch-pago").value = c ? c.fecha_pago : "";
  document.getElementById("ch-destinatario").value = c ? c.destinatario : "";
  document.getElementById("ch-nota").value = c ? c.nota : "";
  openModal("modal-cheque");
}

window.editCheque = function(id) {
  if (!window.AppStorage.isAdmin()) return;
  const c = (state.cheques || []).find(x => x.id === id);
  if (c) openChequeModal(c);
};

window.deleteCheque = async function(id) {
  if (!window.AppStorage.isAdmin()) return;
  const c = (state.cheques || []).find(x => x.id === id);
  if (!c) return;
  if (chequeMovimiento(c)) return alert("Este cheque está cubierto. Primero tocá \"Desmarcar\" para sacar el gasto de Movimientos.");
  if (!confirm(`¿Borrar el cheque de $ ${formatNumber(Math.round(c.importe))} a ${c.destinatario}?`)) return;
  try {
    await window.AppStorage.deleteCheque(id);
    await loadState();
  } catch (e) {
    alert(e.message);
  }
};

async function saveCheque(event) {
  event.preventDefault();
  if (!window.AppStorage.isAdmin()) return alert("No tienes permisos de administrador.");
  const id = document.getElementById("ch-id").value;
  const cheque = {
    id: id || (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).substring(2, 11)),
    importe: parseFloat(document.getElementById("ch-importe").value),
    fecha_emision: document.getElementById("ch-emision").value,
    fecha_pago: document.getElementById("ch-pago").value,
    destinatario: document.getElementById("ch-destinatario").value.trim(),
    nota: document.getElementById("ch-nota").value.trim()
  };
  if (!cheque.importe || cheque.importe <= 0) return alert("Ingresá un importe válido.");
  if (!cheque.fecha_emision || !cheque.fecha_pago) return alert("Completá las dos fechas.");
  if (!cheque.destinatario) return alert("Completá el destinatario.");
  if (cheque.fecha_pago < cheque.fecha_emision) return alert("La fecha de pago no puede ser anterior a la de emisión.");
  const previo = id ? (state.cheques || []).find(x => x.id === id) : null;
  if (previo && chequeMovimiento(previo) && Math.abs(previo.importe - cheque.importe) > 0.001) {
    return alert("Este cheque ya está cubierto. Para cambiar el importe primero tocá \"Desmarcar\".");
  }

  const btn = document.getElementById("ch-submit-btn");
  btn.classList.add("loading");
  try {
    await window.AppStorage.saveCheque(cheque, !id);
    closeModal("modal-cheque");
    await loadState();
  } catch (e) {
    alert(e.message);
  } finally {
    btn.classList.remove("loading");
  }
}

// ================= CUOTAS DEL CRÉDITO BBVA =================
// Pagos de una cuota (cada uno con origen, monto y fecha). Los viejos sin fecha toman la de la cuota.
function cuotaPagos(c) {
  return (c.pagos || []).map(p => ({ ...p, fecha: p.fecha || c.fecha_pago || null }));
}
// Cuánto se pagó de una cuota. Una cuota marcada pagada sin detalle de pozo cuenta como pagada completa.
function cuotaPagado(c) {
  const pz = c.pagos || [];
  if (pz.length) return pz.reduce((s, p) => s + p.monto, 0);
  return c.fecha_pago ? c.importe : 0;
}
// Estado: pagada a término (ok), pagada tarde, vencida (con o sin pago parcial) o por vencer
function cuotaEstado(c) {
  if (c.fecha_pago) {
    const atraso = Math.round((Date.parse(c.fecha_pago) - Date.parse(c.vencimiento)) / 86400000);
    return atraso > 0 ? { tipo: "tarde", atraso } : { tipo: "ok", atraso: 0 };
  }
  const pagado = cuotaPagado(c);
  const falta = Math.max(c.importe - pagado, 0);
  const parcial = pagado > 0;
  const dias = chequeDiasHasta(c.vencimiento);
  return dias < 0
    ? { tipo: "vencida", atraso: -dias, pagado, falta, parcial }
    : { tipo: "pendiente", faltan: dias, pagado, falta, parcial };
}

function cuotasResumen() {
  const porSocio = {};
  let total = 0, pagado = 0, deuda = 0;
  (state.cuotasBbva || []).forEach(c => {
    const s = porSocio[c.socio] = porSocio[c.socio] || { total: 0, pagado: 0, deuda: 0, atrasadas: 0, maxAtraso: 0, tarde: 0 };
    const est = cuotaEstado(c);
    const pg = cuotaPagado(c);
    s.total += c.importe; total += c.importe;
    s.pagado += pg; pagado += pg;
    if (est.tipo === "tarde") s.tarde++;
    if (est.tipo === "vencida") {
      s.deuda += est.falta; deuda += est.falta; s.atrasadas++;
      s.maxAtraso = Math.max(s.maxAtraso, est.atraso);
    }
  });
  return { porSocio, total, pagado, deuda };
}

function renderCuotas() {
  const grilla = document.getElementById("cuotas-grilla");
  const resumen = document.getElementById("cuotas-resumen");
  if (!grilla || !resumen) return;
  const cuotas = state.cuotasBbva || [];
  const isAdmin = window.AppStorage.isAdmin();
  const fmt = v => `$ ${formatNumber(Math.round(v))}`;

  if (cuotas.length === 0) {
    resumen.innerHTML = "";
    grilla.innerHTML = `<div style="text-align:center; color:var(--text-muted); padding:30px 10px;">No se pudieron cargar las cuotas.</div>`;
    return;
  }

  const res = cuotasResumen();
  resumen.innerHTML = PARTNERS.filter(p => res.porSocio[p]).map(p => {
    const s = res.porSocio[p];
    const estado = s.deuda > 0
      ? `<div style="color:#f87171; font-weight:700; margin-top:4px;">Debe ${fmt(s.deuda)}</div><div style="font-size:0.75rem; color:#fca5a5;">${s.atrasadas} cuota${s.atrasadas === 1 ? "" : "s"} vencida${s.atrasadas === 1 ? "" : "s"} · ${s.maxAtraso} día${s.maxAtraso === 1 ? "" : "s"} de atraso</div>`
      : `<div style="color:var(--success); font-weight:700; margin-top:4px;">✅ Al día</div>`;
    const tarde = s.tarde ? `<div style="font-size:0.72rem; color:#facc15; margin-top:2px;">${s.tarde} pagada${s.tarde === 1 ? "" : "s"} tarde</div>` : "";
    return `<div class="sub-stat-card" style="${s.deuda > 0 ? "border-color:rgba(239,68,68,0.4); background:rgba(239,68,68,0.06);" : ""}">
      <div class="sub-stat-title">${p}</div>
      <div style="font-size:0.8rem; color:var(--text-muted);">Pagó ${fmt(s.pagado)} de ${fmt(s.total)}</div>
      ${estado}${tarde}
    </div>`;
  }).join("");

  const numeros = [...new Set(cuotas.map(c => c.numero))].sort((a, b) => a - b);
  const colores = {
    ok: "background:rgba(16,185,129,0.12); border:1px solid rgba(16,185,129,0.35);",
    tarde: "background:rgba(234,179,8,0.12); border:1px solid rgba(234,179,8,0.4);",
    vencida: "background:rgba(239,68,68,0.14); border:1px solid rgba(239,68,68,0.45);",
    pendiente: "background:rgba(255,255,255,0.03); border:1px solid var(--border-color);",
    parcial: "background:rgba(249,115,22,0.12); border:1px solid rgba(249,115,22,0.45);"
  };
  grilla.innerHTML = numeros.map(n => {
    const delMes = PARTNERS.map(p => cuotas.find(c => c.numero === n && c.socio === p)).filter(Boolean);
    const venc = delMes[0].vencimiento;
    const totalMes = delMes.reduce((s, c) => s + c.importe, 0);
    const pagadoMes = delMes.reduce((s, c) => s + cuotaPagado(c), 0);
    const celdas = delMes.map(c => {
      const est = cuotaEstado(c);
      let txt;
      const dd = n => `${n} día${n === 1 ? "" : "s"}`;
      if (est.tipo === "ok") txt = `🟢 Pagó ${formatDate(c.fecha_pago)}`;
      else if (est.tipo === "tarde") txt = `🟡 Pagó ${formatDate(c.fecha_pago)} · ${dd(est.atraso)} tarde`;
      else if (est.tipo === "vencida") txt = est.parcial
        ? `🔴 Pagó ${fmt(est.pagado)} · falta ${fmt(est.falta)} · ${dd(est.atraso)} de atraso`
        : `🔴 Sin pagar · ${dd(est.atraso)} de atraso`;
      else if (est.parcial) txt = `🟠 Pagó ${fmt(est.pagado)} · falta ${fmt(est.falta)} · ${est.faltan === 0 ? "vence hoy" : `vence en ${dd(est.faltan)}`}`;
      else txt = est.faltan === 0 ? "⚪ Vence hoy" : `⚪ Faltan ${dd(est.faltan)}`;
      const pz = cuotaPagos(c);
      if (pz.length) {
        txt += `<div style="margin-top:2px;">💼 ${pz.map(p => (pz.length > 1 || est.parcial) ? `${cuotaOrigenLabel(p.origen)} ${fmt(p.monto)}${pz.length > 1 && p.fecha ? ` (${formatDate(p.fecha).slice(0, 5)})` : ""}` : cuotaOrigenLabel(p.origen)).join(" · ")}</div>`;
      } else if (c.fecha_pago) {
        txt += `<div style="margin-top:2px; color:#facc15;">💼 Falta indicar de qué pozo salió</div>`;
      }
      const color = colores[(est.tipo === "pendiente" && est.parcial) ? "parcial" : est.tipo];
      const click = isAdmin ? `onclick="editCuota('${c.id}')" style="cursor:pointer; ${color} border-radius:10px; padding:8px 10px;"` : `style="${color} border-radius:10px; padding:8px 10px;"`;
      return `<div ${click}>
        <div style="display:flex; justify-content:space-between; gap:6px; font-size:0.85rem;"><strong>${c.socio}</strong><span style="font-family:'Outfit',sans-serif; font-weight:700;">${fmt(c.importe)}</span></div>
        <div style="font-size:0.74rem; color:var(--text-muted); margin-top:3px;">${txt}</div>
      </div>`;
    }).join("");
    return `<div class="mobile-tx-card" style="gap:8px;">
      <div style="display:flex; justify-content:space-between; flex-wrap:wrap; gap:6px; align-items:baseline;">
        <div style="font-weight:700;">Cuota ${n} <span style="font-weight:400; color:var(--text-muted); font-size:0.85rem;">· vence ${formatDate(venc)}</span></div>
        <div style="font-size:0.82rem; color:var(--text-muted);">Total ${fmt(totalMes)} · cobrado ${fmt(pagadoMes)}</div>
      </div>
      <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap:8px;">${celdas}</div>
    </div>`;
  }).join("");
}

// Cuota abierta en el modal: pagos ya registrados (se pueden quitar) antes de guardar
let cuotaEdit = null;

window.editCuota = function(id) {
  if (!window.AppStorage.isAdmin()) return;
  const c = (state.cuotasBbva || []).find(x => x.id === id);
  if (!c) return;
  cuotaEdit = { c, lista: cuotaPagos(c) };
  document.getElementById("cu-id").value = c.id;
  document.getElementById("modal-cuota-title").textContent = `Cuota ${c.numero} · ${c.socio}`;
  document.getElementById("cu-info").textContent = `Vence el ${formatDate(c.vencimiento)}`;
  document.getElementById("cu-importe").value = c.importe;
  document.getElementById("cu-fecha").value = (c.fecha_pago && !(c.pagos || []).length) ? c.fecha_pago : chequeHoyISO();
  const saldos = state.saldosPozo || {};
  document.getElementById("cu-reparto").innerHTML = CUOTA_ORIGENES.map(([val, label]) => {
    let saldoHtml = "";
    if (val !== CUOTA_BOLSILLO && saldos[val] !== undefined) {
      const saldo = saldos[val];
      saldoHtml = `<div class="cu-saldo" data-saldo="${saldo}" style="font-size:0.7rem; font-weight:400; margin-top:2px; color:${saldo > 0 ? "var(--text-muted)" : "#f87171"};">Saldo $ ${formatNumber(Math.round(saldo))}</div>`;
    }
    return `
    <div style="display:flex; gap:8px; align-items:center;">
      <button type="button" class="btn btn-secondary btn-small cu-fill" data-origen="${escapeAttr(val)}" style="flex:0 0 170px; justify-content:flex-start; text-align:left; white-space:normal; flex-direction:column; align-items:flex-start;">${label}${saldoHtml}</button>
      <input type="number" class="text-input cu-monto" data-origen="${escapeAttr(val)}" min="0" step="any" placeholder="$ 0" style="flex:1; min-width:0;">
    </div>`;
  }).join("");
  renderCuotaPrevios();
  openModal("modal-cuota");
};

function cuotaListaTotal() {
  return cuotaEdit ? cuotaEdit.lista.reduce((s, p) => s + p.monto, 0) : 0;
}

// Pagos ya registrados de la cuota abierta, con botón para quitar cada uno
function renderCuotaPrevios() {
  const el = document.getElementById("cu-previos");
  if (!el || !cuotaEdit) return;
  const { c, lista } = cuotaEdit;
  const importe = parseFloat(document.getElementById("cu-importe").value) || 0;
  const pagado = cuotaListaTotal();
  const fmt = v => `$ ${formatNumber(Math.round(v))}`;
  let html = "";
  if (lista.length) {
    html += lista.map((p, i) => `
      <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; padding:6px 10px; background:rgba(255,255,255,0.04); border-radius:8px; font-size:0.82rem;">
        <span>${p.fecha ? formatDate(p.fecha) : "—"} · ${cuotaOrigenLabel(p.origen)}</span>
        <span style="display:flex; align-items:center; gap:8px;"><strong>${fmt(p.monto)}</strong><button type="button" class="btn btn-secondary btn-small" onclick="quitarPagoCuota(${i})" title="Quitar este pago">✕</button></span>
      </div>`).join("");
    const falta = importe - pagado;
    html += `<div style="font-size:0.82rem; margin-top:4px; font-weight:600; color:${falta > 0.01 ? "#fb923c" : "#34d399"};">Pagado ${fmt(pagado)} de ${fmt(importe)}${falta > 0.01 ? ` · Falta ${fmt(falta)}` : " · ✅ Completa"}</div>`;
  } else if (c.fecha_pago) {
    html = `<div style="font-size:0.8rem; color:#facc15;">Figura pagada el ${formatDate(c.fecha_pago)} sin indicar de qué pozo salió. Cargalo abajo.</div>`;
  } else {
    html = `<div style="font-size:0.8rem; color:var(--text-muted);">Todavía no tiene pagos.</div>`;
  }
  el.innerHTML = html;
  actualizarRepartoCuota();
}

window.quitarPagoCuota = function(i) {
  if (!cuotaEdit) return;
  cuotaEdit.lista.splice(i, 1);
  renderCuotaPrevios();
};

// Pozos de donde puede salir la plata de una cuota BBVA
const CUOTA_BOLSILLO = "Bolsillo propio";
const CUOTA_ORIGENES = [
  [CUOTA_BOLSILLO, "👛 Bolsillo propio (no sale de Caja)"],
  ["Franco", "👤 Caja de Franco"], ["David", "👤 Caja de David"], ["Gabriel", "👤 Caja de Gabriel"], ["Sandra", "👤 Caja de Sandra"],
  [SOCIEDAD, "🏛️ Crédito Sociedad"], [BBVA, "🏦 Crédito BBVA"]
];
function cuotaOrigenLabel(o) {
  const f = CUOTA_ORIGENES.find(([v]) => v === o);
  return f ? f[1].replace(" (no sale de Caja)", "") : o;
}

function repartoCuota() {
  return Array.from(document.querySelectorAll("#cu-reparto .cu-monto"))
    .map(i => ({ origen: i.dataset.origen, monto: parseFloat(i.value) || 0 }))
    .filter(p => p.monto > 0);
}

// Lo que falta pagar de la cuota abierta, sin contar el pago nuevo
function cuotaFaltaPrevio() {
  const importe = parseFloat(document.getElementById("cu-importe").value) || 0;
  return Math.round((importe - cuotaListaTotal()) * 100) / 100;
}

function actualizarRepartoCuota() {
  const faltaPrevio = cuotaFaltaPrevio();
  const asignado = repartoCuota().reduce((s, p) => s + p.monto, 0);
  const queda = Math.round((faltaPrevio - asignado) * 100) / 100;
  const el = document.getElementById("cu-asignado");
  if (asignado === 0) { el.style.color = "var(--text-muted)"; el.textContent = faltaPrevio > 0.01 ? `Falta pagar $ ${formatNumber(faltaPrevio)}` : ""; }
  else if (Math.abs(queda) < 0.01) { el.style.color = "#34d399"; el.textContent = `Este pago $ ${formatNumber(asignado)} · ✅ completa la cuota`; }
  else if (queda > 0) { el.style.color = "#fb923c"; el.textContent = `Este pago $ ${formatNumber(asignado)} · pago parcial, quedan $ ${formatNumber(queda)}`; }
  else { el.style.color = "#f87171"; el.textContent = `Te pasaste $ ${formatNumber(-queda)}`; }
  // Avisar si algún pozo no tiene saldo suficiente
  const cortos = repartoCuota().filter(p => {
    const sEl = document.querySelector(`#cu-reparto .cu-fill[data-origen="${CSS.escape(p.origen)}"] .cu-saldo`);
    return sEl && p.monto > parseFloat(sEl.dataset.saldo) + 0.01;
  }).map(p => cuotaOrigenLabel(p.origen));
  if (cortos.length) el.textContent += ` · ⚠ No alcanza el saldo de ${cortos.join(", ")}`;
}

function initRepartoCuota() {
  const cont = document.getElementById("cu-reparto");
  if (!cont) return;
  cont.addEventListener("input", actualizarRepartoCuota);
  document.getElementById("cu-importe").addEventListener("input", renderCuotaPrevios);
  cont.addEventListener("click", e => {
    const b = e.target.closest(".cu-fill");
    if (!b) return;
    const input = cont.querySelector(`.cu-monto[data-origen="${CSS.escape(b.dataset.origen)}"]`);
    const total = cuotaFaltaPrevio();
    const otros = repartoCuota().filter(p => p.origen !== b.dataset.origen).reduce((s, p) => s + p.monto, 0);
    const resto = Math.round((total - otros) * 100) / 100;
    input.value = resto > 0 ? resto : "";
    actualizarRepartoCuota();
  });
  document.getElementById("cu-limpiar").addEventListener("click", () => {
    cont.querySelectorAll(".cu-monto").forEach(i => { i.value = ""; });
    actualizarRepartoCuota();
  });
}

// Total pagado de cuotas por pozo: { origen: monto }
function cuotasPagosPorPozo() {
  const por = {};
  (state.cuotasBbva || []).forEach(c => {
    (c.pagos || []).forEach(p => { por[p.origen] = (por[p.origen] || 0) + p.monto; });
  });
  return por;
}

async function saveCuota(marcarSinPagar) {
  if (!cuotaEdit) return;
  const { c } = cuotaEdit;
  const importe = parseFloat(document.getElementById("cu-importe").value);
  if (!importe || importe <= 0) return alert("Ingresá un importe válido.");
  let body;
  if (marcarSinPagar) {
    if (!confirm(`¿Dejar la cuota ${c.numero} de ${c.socio} sin pagar? Se borran todos sus pagos y la plata vuelve a su pozo.`)) return;
    body = { importe, fecha_pago: null, pagos: [] };
  } else {
    const fecha = document.getElementById("cu-fecha").value;
    const nuevos = repartoCuota();
    if (nuevos.length && !fecha) return alert("Completá la fecha del pago.");
    const lista = cuotaEdit.lista.concat(nuevos.map(p => ({ ...p, fecha })));
    const total = lista.reduce((s, p) => s + p.monto, 0);
    if (total > importe + 0.01) return alert(`Los pagos suman $ ${formatNumber(total)} y la cuota es de $ ${formatNumber(importe)}. Revisá los montos.`);
    const cambioLista = nuevos.length > 0 || lista.length !== (c.pagos || []).length;
    if (!cambioLista && importe === c.importe) return alert("Cargá el monto del pago en algún pozo.");
    let fecha_pago = null;
    if (lista.length && total >= importe - 0.01) {
      fecha_pago = lista.map(p => p.fecha).filter(Boolean).sort().pop() || fecha || chequeHoyISO();
    } else if (!lista.length && c.fecha_pago && !(c.pagos || []).length) {
      fecha_pago = c.fecha_pago; // pagada antes sin detalle de pozo: se mantiene
    }
    body = { importe, fecha_pago, pagos: lista.map(p => ({ origen: p.origen, monto: p.monto, fecha: p.fecha })) };
  }
  const btn = document.getElementById("cu-submit-btn");
  btn.classList.add("loading");
  try {
    await window.AppStorage.saveCuotaBbva(c.id, body);
    closeModal("modal-cuota");
    await loadState();
  } catch (e) {
    alert(e.message);
  } finally {
    btn.classList.remove("loading");
  }
}

// Proveedores de un ítem presupuestado: se guardan en el mismo campo `provider`, separados por " / "
function splitProviders(text) {
  return (text || "").split("/").map(p => p.trim()).filter(Boolean);
}

function escapeAttr(str) {
  return String(str).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function renderProviderChips(b) {
  const chips = splitProviders(b.provider).map(p =>
    `<span class="widget-pill btn-secondary" style="display:inline-block;padding:3px 8px;margin:2px 4px 2px 0;font-size:0.75rem;">${escapeAttr(p)}</span>`
  ).join("") || `<span class="text-muted">Sin proveedor</span>`;
  const editBtn = window.AppStorage.isAdmin()
    ? `<button class="btn btn-secondary btn-small" onclick="editBudgetProviders('${b.id}')" style="padding:2px 8px;font-size:0.75rem;margin-left:2px;" title="Editar o agregar proveedores">✏️</button>`
    : "";
  return chips + editBtn;
}

let bgpProviders = [];

function renderBgpList() {
  const list = document.getElementById("bgp-list");
  list.innerHTML = "";
  if (bgpProviders.length === 0) {
    list.innerHTML = `<div class="text-muted" style="font-size:0.85rem;">Todavía no hay proveedores. Agregá uno abajo.</div>`;
    return;
  }
  bgpProviders.forEach((p, i) => {
    const row = document.createElement("div");
    row.style.cssText = "display:flex; gap:8px; align-items:center;";
    row.innerHTML = `
      <input type="text" class="text-input" style="flex:1" value="${escapeAttr(p)}" list="provider-suggestions">
      <button class="btn btn-danger btn-small" type="button" title="Quitar">X</button>
    `;
    row.querySelector("input").addEventListener("input", e => { bgpProviders[i] = e.target.value; });
    row.querySelector("button").addEventListener("click", () => { bgpProviders.splice(i, 1); renderBgpList(); });
    list.appendChild(row);
  });
}

window.editBudgetProviders = function(id) {
  if (!window.AppStorage.isAdmin()) return;
  const bg = state.budgets.find(b => b.id === id);
  if (!bg) return;
  document.getElementById("bgp-id").value = bg.id;
  document.getElementById("bgp-concept").textContent = bg.concept;
  document.getElementById("bgp-new").value = "";
  bgpProviders = splitProviders(bg.provider);
  renderBgpList();
  openModal("modal-bg-providers");
};

function addBgpProvider(event) {
  event.preventDefault();
  const input = document.getElementById("bgp-new");
  const name = input.value.replace(/\//g, "-").trim();
  if (!name) return;
  bgpProviders.push(name);
  input.value = "";
  renderBgpList();
}

async function saveBudgetProviders() {
  if (!window.AppStorage.isAdmin()) return alert("No tienes permisos de administrador.");
  const id = document.getElementById("bgp-id").value;
  const bg = state.budgets.find(b => b.id === id);
  if (!bg) return;

  // Si quedó algo escrito en "Nuevo proveedor" sin tocar Agregar, también se suma
  const pending = document.getElementById("bgp-new").value.replace(/\//g, "-").trim();
  if (pending) bgpProviders.push(pending);

  const provider = bgpProviders.map(p => p.replace(/\//g, "-").trim()).filter(Boolean).join(" / ");
  const btn = document.getElementById("bgp-save-btn");
  btn.classList.add("loading");
  try {
    await window.AppStorage.updateBudget(id, {
      concept: bg.concept, phase: bg.phase, currency: bg.currency,
      amount: bg.amount, date: bg.date, provider
    });
    closeModal("modal-bg-providers");
    await loadState();
  } catch (e) {
    alert(e.message);
  } finally {
    btn.classList.remove("loading");
  }
}

// 9. ACCIONES DE PRESEPUESTOS (AGREGAR / EDITAR / ELIMINAR)
async function saveBudget(event) {
  event.preventDefault();
  if (!window.AppStorage.isAdmin()) return alert("No tienes permisos de administrador.");

  const id = document.getElementById("bg-id").value;
  const concept = document.getElementById("bg-concept").value.trim();
  const provider = document.getElementById("bg-provider").value.trim();
  const phase = document.getElementById("bg-phase").value.trim() || "General";
  const currency = document.getElementById("bg-currency").value;
  const amount = parseFloat(document.getElementById("bg-amount").value);
  const date = document.getElementById("bg-date").value;

  if (!concept) return alert("Por favor ingresa un concepto");
  if (!amount || amount <= 0) return alert("Por favor ingresa un monto válido mayor a 0");
  if (!date) return alert("Por favor selecciona una fecha");

  const submitBtn = document.getElementById("bg-submit-btn");
  submitBtn.classList.add("loading");

  try {
    const bgData = { concept, provider, phase, currency, amount, date };

    if (id) {
      await window.AppStorage.updateBudget(id, bgData);
    } else {
      bgData.id = crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).substring(2, 9);
      await window.AppStorage.addBudget(bgData);
    }

    closeModal("modal-budget");
    await loadState();
  } catch (e) {
    alert(e.message);
  } finally {
    submitBtn.classList.remove("loading");
  }
}

window.deleteBudget = async function(id) {
  if (!window.AppStorage.isAdmin()) return;
  if (!confirm("¿Estás seguro de que deseas eliminar este presupuesto? Se desasociarán todos los aportes vinculados a él.")) return;

  try {
    await window.AppStorage.deleteBudget(id);
    await loadState();
  } catch (e) {
    alert(e.message);
  }
};

window.editBudget = function(id) {
  if (!window.AppStorage.isAdmin()) return;

  const bg = state.budgets.find(b => b.id === id);
  if (!bg) return;

  document.getElementById("bg-id").value = bg.id;
  document.getElementById("bg-concept").value = bg.concept;
  document.getElementById("bg-provider").value = bg.provider || "";
  document.getElementById("bg-phase").value = bg.phase || "";
  document.getElementById("bg-currency").value = bg.currency;
  document.getElementById("bg-amount").value = bg.amount;
  document.getElementById("bg-date").value = bg.date;

  document.getElementById("modal-bg-title").textContent = "Editar Presupuesto";
  openModal("modal-budget");
};

// 10. GESTIONAR ROL DE ADMINISTRADOR EN PANTALLA
function renderAdminUI() {
  const isAdmin = window.AppStorage.isAdmin();
  
  const adminElements = document.querySelectorAll(".admin-only");
  adminElements.forEach(el => {
    if (isAdmin) el.classList.remove("hidden");
    else el.classList.add("hidden");
  });

  const adminBadge = document.getElementById("admin-status-badge");
  const loginActionBtn = document.getElementById("login-action-btn");
  const secretBtn = document.getElementById("btn-secret-admin");
  
  if (isAdmin) {
    if (adminBadge) {
      adminBadge.classList.add("active");
      adminBadge.innerHTML = `<span style="display:inline-block;width:8px;height:8px;background:var(--success);border-radius:50%"></span> Administrador`;
    }
    if (loginActionBtn) {
      loginActionBtn.classList.remove("hidden");
      loginActionBtn.innerHTML = `Salir Admin`;
    }
    if (secretBtn) secretBtn.classList.add("hidden");
  } else {
    if (adminBadge) {
      adminBadge.classList.remove("active");
      adminBadge.textContent = "";
    }
    if (loginActionBtn) loginActionBtn.classList.add("hidden");
    if (secretBtn) secretBtn.classList.remove("hidden");
  }
}

// 11. ACCIONES DE TRANSACCIONES (AGREGAR / EDITAR / ELIMINAR APORTES)
async function saveTransaction(event) {
  event.preventDefault();
  if (!window.AppStorage.isAdmin()) return alert("No tienes permisos de administrador.");

  const id = document.getElementById("tx-id").value;
  const currency = document.getElementById("tx-currency").value;
  const amount = parseFloat(document.getElementById("tx-amount").value);
  const rateInput = document.getElementById("tx-rate").value;
  // Guardar el rate para AMBAS monedas (para poder calcular equiv histórico correcto)
  const rate = parseFloat(rateInput) || state.dolarBlue.promedio || 1545;
  const budget_id = document.getElementById("tx-budget-id").value;
  const concept = document.getElementById("tx-concept").value.trim();
  const provider = document.getElementById("tx-provider").value.trim();
  let phase = document.getElementById("tx-phase").value.trim();
  const comments = (document.getElementById("tx-comments")?.value || "").trim();
  const isExpenseSelect = document.getElementById("tx-is-expense");
  const is_expense = isExpenseSelect ? (isExpenseSelect.value !== "false") : true;
  const date = document.getElementById("tx-date").value;

  if (!amount || amount <= 0) return alert("Por favor ingresa un monto válido mayor a 0");
  if (currency === "ARS" && (!rate || rate <= 0)) return alert("Por favor ingresa una cotización de dólar válida");
  if (!concept) return alert("Por favor ingresa un concepto");
  if (!date) return alert("Por favor selecciona una fecha");

  // Si se asocia a un presupuesto y el usuario no escribió una categoría propia, heredar la del presupuesto
  if (budget_id && !phase) {
    const associatedBudget = state.budgets.find(b => b.id === budget_id);
    if (associatedBudget && associatedBudget.phase) {
      phase = associatedBudget.phase;
    }
  }
  if (!phase) {
    phase = "General";
  }

  const submitBtn = document.getElementById("tx-submit-btn");
  submitBtn.classList.add("loading");

  try {
    if (id) {
      // Edición: único socio desde el campo readonly
      const partner = document.getElementById("tx-partner-edit").value;
      if (!partner) throw new Error("Elegí de dónde salió el dinero.");
      const txData = {
        partner,
        currency,
        amount,
        rate,
        concept,
        provider,
        phase,
        comments,
        is_expense,
        date,
        budget_id: budget_id || null
      };
      await window.AppStorage.updateTransaction(id, txData);
    } else {
      // Creación: recolectar socios seleccionados desde las casillas de verificación
      const checkedBoxes = document.querySelectorAll('input[name="tx-partner-checkbox"]:checked');
      if (checkedBoxes.length === 0) {
        throw new Error("Por favor selecciona al menos un socio.");
      }
      const usaBbva = Array.from(checkedBoxes).some(cb => cb.value === BBVA);
      if (usaBbva && checkedBoxes.length > 1) {
        throw new Error("El Crédito BBVA se carga solo: desmarcá los demás orígenes.");
      }

      // Crear en bucle un aporte para cada socio seleccionado
      const savePromises = Array.from(checkedBoxes).map(async (cb) => {
        const partnerName = cb.value;
        const txData = {
          id: crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).substring(2, 9),
          partner: partnerName,
          currency,
          amount,
          rate,
          concept,
          provider,
          phase,
          comments,
          is_expense,
          date,
          budget_id: budget_id || null
        };
        return window.AppStorage.addTransaction(txData);
      });

      await Promise.all(savePromises);
    }

    closeModal("modal-transaction");
    await loadState();
  } catch (e) {
    alert(e.message);
  } finally {
    submitBtn.classList.remove("loading");
  }
}

window.deleteTransaction = async function(id) {
  if (!window.AppStorage.isAdmin()) return;
  if (!confirm("¿Estás seguro de que deseas eliminar este aporte?")) return;

  try {
    await window.AppStorage.deleteTransaction(id);
    await loadState();
  } catch (e) {
    alert(e.message);
  }
};

window.editTransaction = function(id) {
  if (!window.AppStorage.isAdmin()) return;
  
  const tx = state.transactions.find(t => t.id === id);
  if (!tx) return;

  document.getElementById("tx-id").value = tx.id;
  
  // Ocultar sección de creación múltiple y mostrar campo único de edición
  document.getElementById("tx-partners-group-create").classList.add("hidden");
  document.getElementById("tx-partners-group-edit").classList.remove("hidden");
  const origenSel = document.getElementById("tx-partner-edit");
  // Si el movimiento tuviera un origen fuera de la lista, se agrega para no perderlo al guardar
  if (!Array.from(origenSel.options).some(o => o.value === tx.partner)) origenSel.add(new Option(tx.partner, tx.partner));
  origenSel.value = tx.partner;

  document.getElementById("tx-currency").value = tx.currency;
  document.getElementById("tx-amount").value = tx.amount;
  document.getElementById("tx-rate").value = tx.rate;
  document.getElementById("tx-budget-id").value = tx.budget_id || "";
  document.getElementById("tx-concept").value = tx.concept;
  document.getElementById("tx-provider").value = tx.provider || "";
  document.getElementById("tx-phase").value = tx.phase || "";
  const commentsInput = document.getElementById("tx-comments");
  if (commentsInput) commentsInput.value = tx.comments || "";
  const isExpenseSelect = document.getElementById("tx-is-expense");
  if (isExpenseSelect) isExpenseSelect.value = isExpenseTransaction(tx) ? "true" : "false";
  document.getElementById("tx-date").value = tx.date;

  toggleRateVisibility();

  document.getElementById("modal-tx-title").textContent = "Editar Aporte / Pago";
  openModal("modal-transaction");
};

// Cargar pago directo a un proveedor / ítem presupuestado
window.payBudgetItem = function(id) {
  const b = state.budgets.find(item => item.id === id);
  if (!b) return;

  const today = new Date().toISOString().split('T')[0];
  document.getElementById("tx-id").value = "";
  document.getElementById("tx-date").value = today;
  document.getElementById("tx-rate").value = state.dolarBlue.promedio || 1545;

  document.getElementById("tx-partners-group-create").classList.remove("hidden");
  document.getElementById("tx-partners-group-edit").classList.add("hidden");
  
  const checkboxes = document.querySelectorAll('input[name="tx-partner-checkbox"]');
  checkboxes.forEach(cb => {
    cb.checked = (cb.value === "Sociedad (Crédito)");
  });

  document.getElementById("tx-budget-id").value = b.id;
  document.getElementById("tx-concept").value = b.concept;
  document.getElementById("tx-provider").value = b.provider || "";
  document.getElementById("tx-phase").value = b.phase || "";
  const commentsInput = document.getElementById("tx-comments");
  if (commentsInput) commentsInput.value = "";
  const isExpenseSelect = document.getElementById("tx-is-expense");
  if (isExpenseSelect) isExpenseSelect.value = "true";
  document.getElementById("tx-currency").value = b.currency || "ARS";
  
  const rateToday = state.dolarBlue.promedio || 1545;
  let spent = 0;
  state.transactions.forEach(tx => {
    if (tx.budget_id === b.id) {
      const amt = parseFloat(tx.amount);
      const rate = parseFloat(tx.rate || 1);
      const rateUsed = rate > 1 ? rate : rateToday;
      if (b.currency === "USD") {
        spent += (tx.currency === "USD" ? amt : amt / rateUsed);
      } else {
        spent += (tx.currency === "ARS" ? amt : amt * rateUsed);
      }
    }
  });

  const remaining = Math.max(parseFloat(b.amount) - spent, 0);
  document.getElementById("tx-amount").value = remaining > 0 ? Math.round(remaining) : "";

  toggleRateVisibility();
  if (typeof updateTxUsdHelper === "function") updateTxUsdHelper();

  document.getElementById("modal-tx-title").textContent = `Registrar Pago: ${b.concept}`;
  openModal("modal-transaction");
};

// 12. GESTIONAR PIN DE ADMIN DESDE LA WEB (CAMBIAR PIN)
async function savePinConfig(event) {
  event.preventDefault();
  if (!window.AppStorage.isAdmin()) return alert("No autorizado.");

  const newPin = document.getElementById("cfg-new-pin").value.trim();
  if (!newPin || newPin.length < 4) {
    return alert("El PIN debe tener al menos 4 caracteres.");
  }

  const submitBtn = document.getElementById("cfg-pin-submit-btn");
  submitBtn.classList.add("loading");

  try {
    await window.AppStorage.updatePin(newPin);
    closeModal("modal-pin-config");
    alert("PIN actualizado exitosamente.");
  } catch (e) {
    alert(e.message);
  } finally {
    submitBtn.classList.remove("loading");
  }
}

// ================= GESTIÓN DE CATEGORÍAS (RUBROS) =================

// Renderiza la lista de categorías en el modal de ajustes
function renderCategoriesConfigList() {
  const container = document.getElementById("categories-config-list");
  container.innerHTML = "";

  state.categories.forEach(cat => {
    const item = document.createElement("div");
    item.className = "category-config-item";
    item.innerHTML = `
      <span class="category-config-name">${cat.name}</span>
      <button class="btn btn-danger btn-small" onclick="deleteCategory('${cat.id}')" style="padding: 4px 8px;">Eliminar</button>
    `;
    container.appendChild(item);
  });
}

// Crea una categoría nueva
async function addCategory(event) {
  event.preventDefault();
  if (!window.AppStorage.isAdmin()) return;

  const input = document.getElementById("cfg-new-category");
  const name = input.value.trim();
  if (!name) return;

  const submitBtn = document.getElementById("cfg-category-submit-btn");
  submitBtn.classList.add("loading");

  try {
    await window.AppStorage.addCategory(name);
    input.value = "";
    await loadState(); // Recargar base de datos
    renderCategoriesConfigList(); // Renderizar lista interna del modal
  } catch (e) {
    alert(e.message);
  } finally {
    submitBtn.classList.remove("loading");
  }
}

// Elimina una categoría
window.deleteCategory = async function(id) {
  if (!window.AppStorage.isAdmin()) return;
  if (!confirm("¿Estás seguro de que deseas eliminar este rubro? No borrará transacciones existentes, pero ya no aparecerá como opción en los formularios.")) return;

  try {
    await window.AppStorage.deleteCategory(id);
    await loadState();
    renderCategoriesConfigList();
  } catch (e) {
    alert(e.message);
  }
};

// 13. GESTIONAR MODAL Y EVENTOS
function openModal(modalId) {
  const modal = document.getElementById(modalId);
  if (modal) {
    modal.classList.add("active");
    if (modalId === "modal-categories") {
      renderCategoriesConfigList();
    }
  }
}

function closeModal(modalId) {
  const modal = document.getElementById(modalId);
  if (modal) {
    modal.classList.remove("active");
    if (modalId === "modal-transaction") {
      document.getElementById("tx-form").reset();
      document.getElementById("tx-id").value = "";
      document.getElementById("modal-tx-title").textContent = "Nuevo Aporte / Gasto";
      const commentsInput = document.getElementById("tx-comments");
      if (commentsInput) commentsInput.value = "";
      const isExpenseSelect = document.getElementById("tx-is-expense");
      if (isExpenseSelect) isExpenseSelect.value = "true";
      
      // Restaurar visualización de creación y checkboxes
      document.getElementById("tx-partners-group-create").classList.remove("hidden");
      document.getElementById("tx-partners-group-edit").classList.add("hidden");
      document.getElementById("tx-partner-edit").value = "";
      
      const checkboxes = document.querySelectorAll('input[name="tx-partner-checkbox"]');
      checkboxes.forEach((cb, idx) => {
        cb.checked = idx === 0;
      });

      document.getElementById("tx-rate").value = state.dolarBlue.promedio;
      toggleRateVisibility();
    } else if (modalId === "modal-budget") {
      document.getElementById("budget-form").reset();
      document.getElementById("bg-id").value = "";
      document.getElementById("modal-bg-title").textContent = "Nuevo Presupuesto Estimado";
    } else if (modalId === "modal-categories") {
      document.getElementById("cfg-new-category").value = "";
    }
  }
}

function updateTxUsdHelper() {
  const currency = document.getElementById("tx-currency").value;
  const amount = parseFloat(document.getElementById("tx-amount").value) || 0;
  const rateInput = parseFloat(document.getElementById("tx-rate").value);
  const rate = rateInput > 1 ? rateInput : (state.dolarBlue.promedio || 1545);
  const helper = document.getElementById("tx-usd-helper");
  if (!helper) return;

  if (amount <= 0) {
    helper.style.display = "none";
    helper.textContent = "";
    return;
  }

  helper.style.display = "block";
  if (currency === "ARS") {
    const usdEquiv = (amount / rate).toFixed(1);
    helper.textContent = `💵 Equivalente de Referencia: USD ${formatNumber(usdEquiv)} (al dólar de $${formatNumber(rate)} ARS de hoy/aporte)`;
  } else {
    const arsEquiv = Math.round(amount * rate);
    helper.textContent = `💵 Equivalente en Pesos: $${formatNumber(arsEquiv)} ARS (al dólar de $${formatNumber(rate)} ARS de hoy/aporte)`;
  }
}

function toggleRateVisibility() {
  const currency = document.getElementById("tx-currency").value;
  const rateGroup = document.getElementById("tx-rate-group");
  const rateInput = document.getElementById("tx-rate");
  const rateLabel = document.getElementById("tx-rate-label");
  
  rateGroup.classList.remove("hidden");
  
  if (currency === "ARS") {
    rateInput.setAttribute("required", "true");
    if (rateLabel) rateLabel.textContent = "Cotización Dólar Blue al momento del aporte (ARS por 1 USD)";
    if (!rateInput.value || parseFloat(rateInput.value) <= 1) {
      rateInput.value = state.dolarBlue.promedio || 1545;
    }
  } else {
    rateInput.setAttribute("required", "true");
    if (rateLabel) rateLabel.textContent = "Cotización Dólar Blue al momento del aporte (para calcular equiv. ARS)";
    if (!rateInput.value || parseFloat(rateInput.value) <= 1) {
      rateInput.value = state.dolarBlue.promedio || 1545;
    }
  }
  updateTxUsdHelper();
}

// 14. INICIO DE SESIÓN DE ADMINISTRADOR
async function handleAdminLogin(event) {
  event.preventDefault();
  const pinInput = document.getElementById("login-pin").value;
  
  const success = await window.AppStorage.login(pinInput);
  if (success) {
    closeModal("modal-login");
    renderAll();
    alert("¡Sesión de Administrador iniciada!");
  } else {
    alert("PIN incorrecto. Inténtalo de nuevo.");
  }
}

function handleLoginAction() {
  if (window.AppStorage.isAdmin()) {
    window.AppStorage.logout();
    renderAll();
    if (typeof showToast === "function") showToast("Sesión de administrador cerrada");
  } else {
    document.getElementById("login-pin").value = "";
    openModal("modal-login");
  }
}

// Lógica de acceso por 4 toques seguidos (Ingreso directo como Admin sin contraseña)
let adminTapCount = 0;
let adminTapTimer = null;

async function handleAdmin4Tap(e) {
  if (e) e.preventDefault();
  
  if (window.AppStorage.isAdmin()) {
    return; // Ya es admin
  }

  adminTapCount++;
  if (adminTapTimer) clearTimeout(adminTapTimer);

  if (adminTapCount >= 4) {
    adminTapCount = 0;
    // Autenticar directamente con el PIN guardado o default
    const pin = localStorage.getItem("control_socios_admin_pin") || "1234";
    const ok = await window.AppStorage.login(pin);
    if (ok) {
      renderAll();
      showToast("Modo Administrador activado");
    } else {
      // Fallback si cambió el PIN en el backend
      document.getElementById("login-pin").value = "";
      openModal("modal-login");
    }
  } else {
    adminTapTimer = setTimeout(() => {
      adminTapCount = 0;
    }, 2500);
  }
}

// Notificación flotante Toast
function showToast(message) {
  let toast = document.getElementById("pwa-toast");
  if (!toast) {
    toast = document.createElement("div");
    toast.id = "pwa-toast";
    toast.style.cssText = "position:fixed;bottom:85px;left:50%;transform:translateX(-50%);background:rgba(99,102,241,0.95);color:#fff;padding:8px 18px;border-radius:20px;font-size:0.82rem;font-weight:500;z-index:10000;transition:all 0.25s ease;box-shadow:0 4px 15px rgba(0,0,0,0.4);pointer-events:none;";
    document.body.appendChild(toast);
  }
  toast.textContent = message;
  toast.style.opacity = "1";
  toast.style.transform = "translateX(-50%) translateY(0)";
  
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => {
    toast.style.opacity = "0";
    toast.style.transform = "translateX(-50%) translateY(10px)";
  }, 2000);
}

// 15. HELPERS DE FORMATEO
function formatCurrency(amount, currency) {
  const formatted = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 0 }).format(amount);
  if (currency === "USD") {
    return `USD ${formatted}`;
  } else {
    return `$ ${formatted} ARS`;
  }
}

// Elimina decimales feos si son enteros
function formatNumber(num) {
  return new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2 }).format(num);
}

function formatDate(dateStr) {
  const date = new Date(dateStr + "T00:00:00");
  return date.toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit", year: "numeric" });
}

// Helper para cambiar entre pestañas programáticamente
function switchTab(tabId) {
  const tabButtons = document.querySelectorAll(".tab-btn");
  tabButtons.forEach(b => {
    if (b.getAttribute("data-tab") === tabId) {
      b.classList.add("active");
    } else {
      b.classList.remove("active");
    }
  });

  state.activeTab = tabId;

  document.querySelectorAll(".tab-content").forEach(content => {
    content.classList.add("hidden");
  });

  const target = document.getElementById(tabId);
  if (target) target.classList.remove("hidden");

  if (tabId === "tab-graficos") {
    renderCharts();
  }

  toggleTabButtons();
}

// 15. INICIALIZAR LISTENERS Y EVENTOS DE LA APLICACIÓN
function initEventListeners() {
  // Transacciones
  document.getElementById("tx-form").addEventListener("submit", saveTransaction);
  document.getElementById("tx-currency").addEventListener("change", () => {
    toggleRateVisibility();
    updateTxUsdHelper();
  });
  document.getElementById("tx-amount").addEventListener("input", updateTxUsdHelper);
  document.querySelectorAll('input[name="tx-partner-checkbox"]').forEach(cb => cb.addEventListener("change", () => {
    // El BBVA va solo: al marcarlo se desmarcan los demás orígenes, y viceversa
    if (cb.checked) {
      document.querySelectorAll('input[name="tx-partner-checkbox"]').forEach(other => {
        if (other !== cb && (cb.value === BBVA || other.value === BBVA)) other.checked = false;
      });
    }
  }));
  document.getElementById("tx-rate").addEventListener("input", updateTxUsdHelper);
  document.getElementById("tx-budget-id").addEventListener("change", (e) => {
    const budgetId = e.target.value;
    if (budgetId) {
      const budget = state.budgets.find(b => b.id === budgetId);
      if (budget) {
        if (budget.provider) {
          document.getElementById("tx-provider").value = budget.provider;
        }
        if (budget.concept) {
          const conceptInput = document.getElementById("tx-concept");
          if (!conceptInput.value) conceptInput.value = budget.concept;
        }
        if (budget.phase) {
          document.getElementById("tx-phase").value = budget.phase;
        }
        const isExpenseSelect = document.getElementById("tx-is-expense");
        if (isExpenseSelect) isExpenseSelect.value = "true";
      }
    }
  });
  
  // Presupuestos
  document.getElementById("budget-form").addEventListener("submit", saveBudget);
  document.getElementById("bgp-add-form").addEventListener("submit", addBgpProvider);
  document.getElementById("bgp-save-btn").addEventListener("click", saveBudgetProviders);
  
  // Cambiar PIN
  document.getElementById("pin-config-form").addEventListener("submit", savePinConfig);

  // Crear Categorías
  document.getElementById("category-add-form").addEventListener("submit", addCategory);
  
  // Botón Registrar Pago en Pestaña Pagos
  const btnAddPayment = document.getElementById("btn-add-payment");
  if (btnAddPayment) {
    btnAddPayment.addEventListener("click", () => {
      const today = new Date().toISOString().split('T')[0];
      document.getElementById("tx-id").value = "";
      document.getElementById("tx-date").value = today;
      document.getElementById("tx-rate").value = state.dolarBlue.promedio || 1545;

      document.getElementById("tx-partners-group-create").classList.remove("hidden");
      document.getElementById("tx-partners-group-edit").classList.add("hidden");
      
      const checkboxes = document.querySelectorAll('input[name="tx-partner-checkbox"]');
      checkboxes.forEach(cb => {
        cb.checked = (cb.value === "Sociedad (Crédito)");
      });

      document.getElementById("tx-budget-id").value = "";
      document.getElementById("tx-concept").value = "";
      document.getElementById("tx-provider").value = "";
      document.getElementById("tx-phase").value = "";
      const commentsInput = document.getElementById("tx-comments");
      if (commentsInput) commentsInput.value = "";
      const isExpenseSelect = document.getElementById("tx-is-expense");
      if (isExpenseSelect) isExpenseSelect.value = "true";
      document.getElementById("tx-amount").value = "";
      document.getElementById("tx-currency").value = "ARS";

      toggleRateVisibility();
      if (typeof updateTxUsdHelper === "function") updateTxUsdHelper();

      document.getElementById("modal-tx-title").textContent = "Registrar Nuevo Pago / Gasto";
      openModal("modal-transaction");
    });
  }

  const filterPagosOrigen = document.getElementById("filter-pagos-origen");
  if (filterPagosOrigen) {
    filterPagosOrigen.addEventListener("change", renderPayments);
  }

  const filterResumenOrigen = document.getElementById("filter-resumen-origen");
  if (filterResumenOrigen) {
    filterResumenOrigen.addEventListener("change", renderResumenCuenta);
  }

  const filterResumenTipo = document.getElementById("filter-resumen-tipo");
  if (filterResumenTipo) {
    filterResumenTipo.addEventListener("change", renderResumenCuenta);
  }

  // Activadores de 4 toques para ingresar como Admin
  document.querySelectorAll(".admin-secret-target").forEach(el => {
    el.addEventListener("click", handleAdmin4Tap);
  });
  
  // Botones de Modales
  document.getElementById("btn-add-tx").addEventListener("click", () => {
    const today = new Date().toISOString().split('T')[0];
    document.getElementById("tx-id").value = "";
    document.getElementById("tx-date").value = today;
    document.getElementById("tx-rate").value = state.dolarBlue.promedio || 1350;
    document.getElementById("tx-budget-id").value = "";
    document.getElementById("tx-concept").value = "";
    document.getElementById("tx-provider").value = "";
    document.getElementById("tx-phase").value = "";
    const commentsInput = document.getElementById("tx-comments");
    if (commentsInput) commentsInput.value = "";
    const isExpenseSelect = document.getElementById("tx-is-expense");
    if (isExpenseSelect) isExpenseSelect.value = "true";
    document.getElementById("tx-amount").value = "";
    toggleRateVisibility();
    openModal("modal-transaction");
  });
  
  document.getElementById("btn-add-budget").addEventListener("click", () => {
    const today = new Date().toISOString().split('T')[0];
    document.getElementById("bg-date").value = today;
    document.getElementById("bg-phase").value = "";
    openModal("modal-budget");
  });

  document.getElementById("btn-pin-settings").addEventListener("click", () => {
    document.getElementById("cfg-new-pin").value = "";
    openModal("modal-pin-config");
  });

  const loginActionBtn = document.getElementById("login-action-btn");
  if (loginActionBtn) {
    loginActionBtn.addEventListener("click", handleLoginAction);
  }

  document.getElementById("btn-category-settings").addEventListener("click", () => {
    openModal("modal-categories");
  });

  // Buscador Global
  document.getElementById("global-search").addEventListener("input", (e) => {
    state.searchQuery = e.target.value;
    renderTransactions();
    renderBudgets();
  });

  // Tareas de Obra del Proyecto
  const btnAddTask = document.getElementById("btn-add-project-task");
  if (btnAddTask) {
    btnAddTask.addEventListener("click", () => {
      document.getElementById("task-name").value = "";
      document.getElementById("task-progress").value = "0";
      openModal("modal-project-task");
    });
  }

  const formTask = document.getElementById("project-task-form");
  if (formTask) {
    formTask.addEventListener("submit", (e) => {
      e.preventDefault();
      try {
        const name = document.getElementById("task-name").value;
        const phase = document.getElementById("task-phase").value;
        const progress = document.getElementById("task-progress").value;
        
        window.AppStorage.addProjectTask({ phase, name, progress });
        closeModal("modal-project-task");
        renderCharts();
        toast("Nueva tarea de obra agregada con éxito.");
      } catch (err) {
        alert(err.message);
      }
    });
  }

  // Compartir por WhatsApp
  const btnShare = document.getElementById("btn-share-whatsapp");
  if (btnShare) btnShare.addEventListener("click", shareWhatsAppSummary);

  // Filtros
  document.getElementById("filter-socio").addEventListener("change", renderTransactions);
  document.getElementById("filter-moneda").addEventListener("change", renderTransactions);
  document.getElementById("filter-fase").addEventListener("change", renderTransactions);
  document.getElementById("filter-budget-fase").addEventListener("change", renderBudgets);

  // Clic en la tarjeta "Usado en Obra" del Crédito para ver sus salidas
  const creditUsedBox = document.getElementById("caja-credito-used-box");
  if (creditUsedBox) {
    creditUsedBox.addEventListener("click", openCreditOutputsModal);
  }

  // Botón dentro del modal para ir directo a la pestaña de Pagos filtrando por Crédito
  const btnGotoPagosCredito = document.getElementById("btn-goto-pagos-credito");
  if (btnGotoPagosCredito) {
    btnGotoPagosCredito.addEventListener("click", () => {
      closeModal("modal-credito-history");
      const filterPagosOrigen = document.getElementById("filter-pagos-origen");
      if (filterPagosOrigen) filterPagosOrigen.value = "Sociedad (Crédito)";
      switchTab("tab-pagos");
      renderPayments();
    });
  }

  // ¿Cuánto gasté?
  document.getElementById("cuanto-q").addEventListener("input", renderCuanto);
  document.getElementById("cuanto-group").addEventListener("change", renderCuanto);
  document.getElementById("cuanto-clear").addEventListener("click", () => {
    document.getElementById("cuanto-q").value = "";
    renderCuanto();
  });

  // Navegación de pestañas (Tabs)
  const tabButtons = document.querySelectorAll(".tab-btn");
  tabButtons.forEach(btn => {
    btn.addEventListener("click", () => {
      const tabId = btn.getAttribute("data-tab");
      switchTab(tabId);
    });
  });

  const cajaCuotasCard = document.getElementById("caja-cuotas-card");
  if (cajaCuotasCard) cajaCuotasCard.addEventListener("click", () => switchTab("tab-cuotas"));
  const cuotaForm = document.getElementById("cuota-form");
  if (cuotaForm) cuotaForm.addEventListener("submit", e => { e.preventDefault(); saveCuota(false); });
  const cuImpaga = document.getElementById("cu-impaga-btn");
  if (cuImpaga) cuImpaga.addEventListener("click", () => saveCuota(true));
  initRepartoCuota();

  const cajaChequesCard = document.getElementById("caja-cheques-card");
  if (cajaChequesCard) cajaChequesCard.addEventListener("click", () => switchTab("tab-cheques"));

  // Cheques
  const btnAddCheque = document.getElementById("btn-add-cheque");
  if (btnAddCheque) btnAddCheque.addEventListener("click", () => openChequeModal(null));
  const chequeForm = document.getElementById("cheque-form");
  if (chequeForm) chequeForm.addEventListener("submit", saveCheque);
  const cubrirForm = document.getElementById("cubrir-form");
  if (cubrirForm) cubrirForm.addEventListener("submit", cubrirCheque);
  initRepartoCheque();
  const filterCheques = document.getElementById("filter-cheques-estado");
  if (filterCheques) filterCheques.addEventListener("change", renderCheques);

  // Cerrar modales con clic en la X u overlay
  const closeButtons = document.querySelectorAll(".modal-close");
  closeButtons.forEach(btn => {
    btn.addEventListener("click", () => {
      const modal = btn.closest(".modal-overlay");
      if (modal) closeModal(modal.id);
    });
  });

  const overlays = document.querySelectorAll(".modal-overlay");
  overlays.forEach(overlay => {
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) {
        closeModal(overlay.id);
      }
    });
  });
  
  const modalContainers = document.querySelectorAll(".modal-container");
  modalContainers.forEach(container => {
    container.addEventListener("click", (e) => {
      e.stopPropagation();
    });
  });

  // Editar Meta Global del Proyecto
  document.getElementById("btn-edit-target-budget").addEventListener("click", async () => {
    if (!window.AppStorage.isAdmin()) return;
    const current = state.targetBudget || 200000;
    const input = prompt("Ingresa el monto de la Meta Global del Proyecto en USD (ej: 250000):", current);
    if (input === null) return;
    
    const parsed = parseFloat(input);
    if (isNaN(parsed) || parsed <= 0) {
      alert("Por favor ingresa un número válido mayor a 0.");
      return;
    }
    
    try {
      await window.AppStorage.updateTargetBudget(parsed);
      await loadState();
      renderAll();
      alert("Meta global actualizada con éxito.");
    } catch (e) {
      alert(e.message);
    }
  });
}

// 17b. CAJA — FONDOS SIN ASIGNAR Y CRÉDITO DE LA SOCIEDAD
function renderCaja() {
  const rateToday = state.dolarBlue.promedio || 1545;

  // 1. Filtrar aportes de SOCIOS que ingresaron a Caja (no asignados a un gasto)
  const unassigned = state.transactions.filter(tx => !isExpenseTransaction(tx) && tx.partner !== SOCIEDAD && tx.partner !== BBVA);

  // Totales por moneda
  let cajaUSD = 0;
  let cajaARS = 0;

  // Detalle por socio: { partner: { usd, ars } }
  const byPartner = {};

  unassigned.forEach(tx => {
    const amt = parseFloat(tx.amount);
    const p = tx.partner;
    if (!byPartner[p]) byPartner[p] = { usd: 0, ars: 0 };

    if (tx.currency === 'USD') {
      cajaUSD += amt;
      byPartner[p].usd += amt;
    } else {
      cajaARS += amt;
      byPartner[p].ars += amt;
    }
  });

  // 2. Fondo Crédito / Préstamo Sociedad
  let totalCreditARS = 0;
  let totalCreditUSD = 0;
  let usedCreditARS = 0;

  state.transactions.forEach(tx => {
    if (tx.partner === "Sociedad (Crédito)") {
      const amt = parseFloat(tx.amount);
      const rate = parseFloat(tx.rate || 1);
      const rateUsed = rate > 1 ? rate : rateToday;
      const arsVal = tx.currency === 'USD' ? amt * rateUsed : amt;
      const usdVal = tx.currency === 'USD' ? amt : (rateUsed > 1 ? amt / rateUsed : amt / rateToday);

      if (isExpenseTransaction(tx)) {
        usedCreditARS += arsVal;
      } else {
        totalCreditARS += arsVal;
        totalCreditUSD += usdVal;
      }
    }
  });

  // Cuotas BBVA pagadas con plata de algún pozo: se descuentan del saldo de ese pozo (no es gasto de obra)
  const cuotasPozo = cuotasPagosPorPozo();
  const cuotasSociedad = cuotasPozo[SOCIEDAD] || 0;
  const cuotasBbvaFondo = cuotasPozo[BBVA] || 0;
  let cuotasSociosCaja = 0;
  PARTNERS.forEach(p => {
    if (!cuotasPozo[p]) return;
    cuotasSociosCaja += cuotasPozo[p];
    cajaARS -= cuotasPozo[p];
    if (!byPartner[p]) byPartner[p] = { usd: 0, ars: 0 };
    byPartner[p].ars -= cuotasPozo[p];
  });

  const availableCreditARS = Math.max(totalCreditARS - usedCreditARS - cuotasSociedad, 0);

  // Fondo Crédito BBVA
  let bbvaTotalARS = 0;
  let bbvaUsedARS = 0;
  state.transactions.forEach(tx => {
    if (tx.partner !== BBVA) return;
    const amt = parseFloat(tx.amount);
    const rate = parseFloat(tx.rate || 1);
    const rateUsed = rate > 1 ? rate : rateToday;
    const arsVal = tx.currency === 'USD' ? amt * rateUsed : amt;
    if (isExpenseTransaction(tx)) {
      bbvaUsedARS += arsVal;
    } else {
      bbvaTotalARS += arsVal;
    }
  });
  const setTxt = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  setTxt('caja-bbva-total', `$ ${formatNumber(Math.round(bbvaTotalARS))} ARS`);
  setTxt('caja-bbva-used', `$ ${formatNumber(Math.round(bbvaUsedARS))} ARS`);
  setTxt('caja-bbva-available', `$ ${formatNumber(Math.round(bbvaTotalARS - bbvaUsedARS - cuotasBbvaFondo))} ARS`);
  state.saldosPozo = { [SOCIEDAD]: availableCreditARS, [BBVA]: bbvaTotalARS - bbvaUsedARS - cuotasBbvaFondo };
  PARTNERS.forEach(p => { state.saldosPozo[p] = byPartner[p] ? byPartner[p].ars : 0; });
  setTxt('caja-bbva-cuotas', cuotasBbvaFondo ? `Ya descontado: $ ${formatNumber(Math.round(cuotasBbvaFondo))} de cuotas` : '');
  setTxt('caja-credito-cuotas', cuotasSociedad ? `Ya descontado: $ ${formatNumber(Math.round(cuotasSociedad))} de cuotas` : '');
  setTxt('caja-ars-cuotas', cuotasSociosCaja ? `Ya descontado: $ ${formatNumber(Math.round(cuotasSociosCaja))} de cuotas BBVA` : '');
  const pozosEl = document.getElementById('caja-cuotas-pozos');
  if (pozosEl) {
    const filas = CUOTA_ORIGENES.filter(([o]) => cuotasPozo[o]).map(([o]) =>
      `<span style="background:rgba(14,165,233,0.1); border:1px solid rgba(14,165,233,0.25); border-radius:8px; padding:3px 9px;">${cuotaOrigenLabel(o)}: <strong>$ ${formatNumber(Math.round(cuotasPozo[o]))}</strong></span>`);
    const sinPozo = (state.cuotasBbva || []).filter(c => c.fecha_pago && !(c.pagos || []).length).length;
    pozosEl.style.display = (filas.length || sinPozo) ? "" : "none";
    pozosEl.innerHTML = `<div style="color:var(--text-muted); margin-bottom:6px;">💼 Pagos de cuotas por pozo <span style="font-size:0.72rem;">(descontados de cada saldo, no suman a la obra)</span></div>
         <div style="display:flex; flex-wrap:wrap; gap:6px;">${filas.join("")}</div>
         ${sinPozo ? `<div style="color:#facc15; margin-top:6px;">⚠ ${sinPozo} cuota${sinPozo === 1 ? "" : "s"} pagada${sinPozo === 1 ? "" : "s"} sin indicar el pozo</div>` : ""}`;
  }

  // Pagos hechos con aportes directos de los socios + total gastado en obra
  let sociosPagadoARS = 0;
  let sociedadPagadoARS = 0;
  const sociosPagadoPor = {};
  state.transactions.forEach(tx => {
    if (!isExpenseTransaction(tx)) return;
    const amt = parseFloat(tx.amount);
    const rate = parseFloat(tx.rate || 1);
    const rateUsed = rate > 1 ? rate : rateToday;
    const arsVal = tx.currency === 'USD' ? amt * rateUsed : amt;
    if (PARTNERS.includes(tx.partner)) {
      sociosPagadoARS += arsVal;
      sociosPagadoPor[tx.partner] = (sociosPagadoPor[tx.partner] || 0) + arsVal;
    } else if (tx.partner === SOCIEDAD) {
      sociedadPagadoARS += arsVal;
    }
  });
  const totalGastadoARS = sociosPagadoARS + sociedadPagadoARS + bbvaUsedARS;
  setTxt('caja-socios-pagos-total', `$ ${formatNumber(Math.round(sociosPagadoARS))} ARS`);
  const sociosDetalle = document.getElementById('caja-socios-pagos-detalle');
  if (sociosDetalle) {
    sociosDetalle.innerHTML = PARTNERS.filter(p => sociosPagadoPor[p]).map(p =>
      `<span style="background:rgba(99,102,241,0.1); border:1px solid rgba(99,102,241,0.25); border-radius:8px; padding:4px 10px;"><span style="color:var(--text-muted);">${p}:</span> <strong style="color:var(--primary-light);">$ ${formatNumber(Math.round(sociosPagadoPor[p]))}</strong></span>`
    ).join("");
  }
  setTxt('caja-total-gastado', `$ ${formatNumber(Math.round(totalGastadoARS))} ARS`);

  // Cuotas del crédito BBVA
  const cu = cuotasResumen();
  setTxt('caja-cuotas-pagado', `$ ${formatNumber(Math.round(cu.pagado))}`);
  setTxt('caja-cuotas-deuda', `$ ${formatNumber(Math.round(cu.deuda))}`);
  setTxt('caja-cuotas-resta', `$ ${formatNumber(Math.round(cu.total - cu.pagado))}`);
  const deudores = PARTNERS.filter(p => cu.porSocio[p] && cu.porSocio[p].deuda > 0);
  setTxt('caja-cuotas-detalle', (state.cuotasBbva || []).length === 0
    ? 'Sin cuotas cargadas.'
    : deudores.length
      ? 'Deben: ' + deudores.map(p => `${p} $ ${formatNumber(Math.round(cu.porSocio[p].deuda))}`).join(' · ')
      : '✅ Todos al día');

  // Cheques emitidos
  const cheques = state.cheques || [];
  const chequesTotal = cheques.reduce((s, c) => s + c.importe, 0);
  const pendientes = cheques.filter(c => !chequeMovimiento(c));
  const chequesPend = pendientes.reduce((s, c) => s + c.importe, 0);
  const nCub = cheques.length - pendientes.length;
  setTxt('caja-cheques-total', `$ ${formatNumber(Math.round(chequesTotal))} ARS`);
  setTxt('caja-cheques-detalle', cheques.length
    ? `${cheques.length} cheque${cheques.length === 1 ? "" : "s"} · 🟢 Cubiertos: $ ${formatNumber(Math.round(chequesTotal - chequesPend))} (${nCub}) · ⏳ Sin cubrir: $ ${formatNumber(Math.round(chequesPend))} (${pendientes.length})`
    : 'Todavía no se cargó ningún cheque.');
  setTxt('caja-total-gastado-desglose', `👥 Socios $ ${formatNumber(Math.round(sociosPagadoARS))} + 🏛️ Sociedad $ ${formatNumber(Math.round(sociedadPagadoARS))} + 🏦 BBVA $ ${formatNumber(Math.round(bbvaUsedARS))}`);

  // Actualizar tarjeta de Crédito Sociedad
  const credTotalElem = document.getElementById('caja-credito-total');
  if (credTotalElem) credTotalElem.textContent = `$ ${formatNumber(Math.round(totalCreditARS))} ARS`;

  const credTotalUsdElem = document.getElementById('caja-credito-total-usd');
  if (credTotalUsdElem) {
    credTotalUsdElem.textContent = `(equiv. usd ${formatNumber(Math.round(totalCreditUSD))})`;
  }

  const credUsedElem = document.getElementById('caja-credito-used');
  if (credUsedElem) credUsedElem.textContent = `$ ${formatNumber(Math.round(usedCreditARS))} ARS`;

  const credAvailElem = document.getElementById('caja-credito-available');
  if (credAvailElem) credAvailElem.textContent = `$ ${formatNumber(Math.round(availableCreditARS))} ARS`;

  const hasAnything = cajaUSD > 0 || cajaARS > 0;
  const usdInARS = cajaUSD * rateToday;
  const arsInUSD = cajaARS / rateToday;
  const totalEquivARS = usdInARS + cajaARS;

  // Actualizar totales de Caja Socios
  document.getElementById('caja-usd-total').textContent =
    `USD ${new Intl.NumberFormat('es-AR', { maximumFractionDigits: 0 }).format(cajaUSD)}`;
  document.getElementById('caja-ars-total').textContent =
    `$ ${new Intl.NumberFormat('es-AR', { maximumFractionDigits: 0 }).format(cajaARS)}`;

  document.getElementById('caja-usd-ars-equiv').textContent = cajaUSD > 0
    ? `≈ $ ${new Intl.NumberFormat('es-AR', { maximumFractionDigits: 0 }).format(usdInARS)} ARS al dólar de hoy`
    : 'Sin fondos USD sin asignar';

  document.getElementById('caja-ars-usd-equiv').textContent = cajaARS > 0
    ? `≈ USD ${new Intl.NumberFormat('es-AR', { maximumFractionDigits: 2 }).format(arsInUSD)} al dólar de hoy`
    : 'Sin fondos ARS sin asignar';

  document.getElementById('caja-total-ars-equiv').textContent = hasAnything
    ? `Total equiv. ≈ $ ${new Intl.NumberFormat('es-AR', { maximumFractionDigits: 0 }).format(totalEquivARS)} ARS`
    : '';

  // Mostrar / ocultar secciones
  document.getElementById('caja-empty').style.display = (hasAnything || totalCreditARS > 0) ? 'none' : 'block';
  document.getElementById('caja-detalle').style.display = hasAnything && Object.keys(byPartner).length > 0 ? 'block' : 'none';

  // Renderizar chips por socio
  const detalleBody = document.getElementById('caja-detalle-body');
  detalleBody.innerHTML = '';
  Object.entries(byPartner).forEach(([partner, totals]) => {
    const parts = [];
    if (totals.usd > 0) parts.push(`<span style="color:#10b981;font-weight:600">USD ${new Intl.NumberFormat('es-AR',{maximumFractionDigits:0}).format(totals.usd)}</span>`);
    if (totals.ars > 0) parts.push(`<span style="color:var(--primary-light);font-weight:600">$ ${new Intl.NumberFormat('es-AR',{maximumFractionDigits:0}).format(totals.ars)} ARS</span>`);
    const chip = document.createElement('div');
    chip.style.cssText = 'background:rgba(255,255,255,0.04); border:1px solid rgba(255,255,255,0.08); border-radius:8px; padding:8px 12px; font-size:0.82rem;';
    chip.innerHTML = `<span style="color:var(--text-muted);margin-right:6px;">${partner}:</span>${parts.join(' + ')}`;
    detalleBody.appendChild(chip);
  });

  // Colorear la sección según estado
  const section = document.getElementById('caja-section');
  if (!hasAnything && totalCreditARS === 0) {
    section.style.borderColor = 'rgba(255,255,255,0.06)';
    section.style.background = 'rgba(13,17,23,0.3)';
  } else {
    section.style.borderColor = 'rgba(16,185,129,0.25)';
    section.style.background = 'linear-gradient(135deg, rgba(16,185,129,0.06) 0%, rgba(13,17,23,0.5) 100%)';
  }
}

// 17. RENDERIZAR TABLA DE NIVELACIÓN DE APORTES (100% BASE PESOS ARS)
function renderEqualizationTable() {
  const tbody = document.getElementById("equalization-table-body");
  const mobileList = document.getElementById("mobile-equalization-list");
  const stats = state.partnerStats;

  if (!tbody) return;
  tbody.innerHTML = "";
  if (mobileList) mobileList.innerHTML = "";
  if (!stats) return;

  const rateToday = state.dolarBlue.promedio || 1545;

  // 1. Calcular el valor acumulado real en Pesos (ARS) de cada socio
  const partnerArsTotals = {};
  PARTNERS.forEach(p => { partnerArsTotals[p] = 0; });

  state.transactions.forEach(tx => {
    const amount = parseFloat(tx.amount);
    const rate = parseFloat(tx.rate || 1);
    const txRate = rate > 1 ? rate : rateToday;
    const arsVal = tx.currency === "ARS" ? amount : amount * txRate;
    partnerShares(tx).forEach(([p, f]) => { partnerArsTotals[p] += arsVal * f; });
  });

  // 2. Encontrar el Máximo Aportado en Pesos (ARS)
  let maxARS = 0;
  PARTNERS.forEach(p => {
    if (partnerArsTotals[p] > maxARS) maxARS = partnerArsTotals[p];
  });

  // 3. Ordenar socios por mayor aportante en Pesos (Líder primero)
  const sortedPartners = [...PARTNERS].sort((a, b) => partnerArsTotals[b] - partnerArsTotals[a]);

  sortedPartners.forEach((p, index) => {
    const totalARS = partnerArsTotals[p];
    const rawDiffARS = maxARS - totalARS;
    
    // Umbral de tolerancia de redondeo: si la diferencia es menor a $100 ARS se considera nivelado
    const isLevel = rawDiffARS < 100;
    const diffARS = isLevel ? 0 : Math.round(rawDiffARS);
    const refUSD = isLevel ? 0 : Math.round(diffARS / rateToday);

    let statusBadge = "";
    if (isLevel && maxARS > 0) {
      if (index === 0) {
        statusBadge = `<span class="badge-desviacion underspent" style="background:rgba(16,185,129,0.2);color:var(--success-light);padding:4px 8px;border-radius:6px;font-size:0.75rem;">👑 Máximo Aportante</span>`;
      } else {
        statusBadge = `<span class="badge-desviacion underspent" style="background:rgba(16,185,129,0.15);color:#34d399;padding:4px 8px;border-radius:6px;font-size:0.75rem;">✅ Nivelado</span>`;
      }
    } else if (maxARS === 0) {
      statusBadge = `<span class="badge-desviacion text-muted" style="font-size:0.75rem;">Sin aportes</span>`;
    } else {
      statusBadge = `<span class="badge-desviacion overspent" style="background:rgba(239,68,68,0.15);color:#f87171;padding:4px 8px;border-radius:6px;font-size:0.75rem;">Falta Nivelar</span>`;
    }

    const diffText = isLevel
      ? `<span class="text-success" style="font-weight:600">Nivelado</span>`
      : `<span style="font-weight:700;color:var(--text-main);font-size:0.95rem;">$ ${new Intl.NumberFormat("es-AR",{maximumFractionDigits:0}).format(diffARS)} ARS <span style="font-size:0.78rem;color:var(--text-muted);font-weight:normal;">(Ref: USD ${refUSD})</span></span>`;

    // ── FILA DESKTOP ──────────────────────────────────────────
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td><strong>${p}</strong></td>
      <td>${diffText}</td>
      <td>${statusBadge}</td>
    `;
    tbody.appendChild(tr);

    // ── TARJETA MÓVIL (SOLO IMPORTE FALTANTE PARA IGUALAR EN PESOS) ─────
    if (mobileList) {
      const card = document.createElement("div");
      card.className = "mobile-tx-card";
      card.innerHTML = `
        <div class="mobile-tx-header" style="margin-bottom:8px;">
          <span class="mobile-tx-partner" style="font-size:1.05rem;">${p}</span>
          <span>${statusBadge}</span>
        </div>
        <div style="display:flex; justify-content:space-between; align-items:center; font-size:0.9rem; padding-top:4px;">
          <span style="color:var(--text-muted);">Falta igualar</span>
          <span>${diffText}</span>
        </div>
      `;
      mobileList.appendChild(card);
    }
  });
}

const renderEqualizationBoard = renderEqualizationTable;

// 18. COMPARTIR RESUMEN DEL PROYECTO POR WHATSAPP (100% BASE PESOS ARS - FORMATO EJECUTIVO)
function shareWhatsAppSummary() {
  const stats = state.partnerStats || {};
  const rateToday = state.dolarBlue.promedio || 1545;
  
  let totalUSD = 0;
  let totalARS = 0;
  let totalPaidARS = 0;
  let totalCreditARS = 0;
  let usedCreditARS = 0;
  let unassignedPartnersARS = 0;
  let totalBbvaARS = 0;
  let usedBbvaARS = 0;

  const partnerArsTotals = {};
  PARTNERS.forEach(p => { partnerArsTotals[p] = 0; });

  state.transactions.forEach(tx => {
    const amt = parseFloat(tx.amount);
    const rate = parseFloat(tx.rate || 1);
    const rateUsed = rate > 1 ? rate : rateToday;
    const arsVal = tx.currency === 'USD' ? amt * rateUsed : amt;
    const usdVal = tx.currency === 'USD' ? amt : (amt / rateUsed);

    totalARS += arsVal;
    totalUSD += usdVal;

    const isExpense = isExpenseTransaction(tx);

    partnerShares(tx).forEach(([p, f]) => { partnerArsTotals[p] += arsVal * f; });
    if (PARTNERS.includes(tx.partner)) {
      if (!isExpense) {
        unassignedPartnersARS += arsVal;
      }
    } else if (tx.partner === BBVA) {
      if (isExpense) {
        usedBbvaARS += arsVal;
      } else {
        totalBbvaARS += arsVal;
      }
    } else if (tx.partner === SOCIEDAD) {
      if (isExpense) {
        usedCreditARS += arsVal;
      } else {
        totalCreditARS += arsVal;
      }
    }

    // Si es un gasto/pago ejecutado a obra
    if (isExpense) {
      totalPaidARS += arsVal;
    }
  });

  const pozoCuotas = cuotasPagosPorPozo();
  const cuotasSociosWa = PARTNERS.reduce((s, p) => s + (pozoCuotas[p] || 0), 0);
  const availableCreditARS = Math.max(totalCreditARS - usedCreditARS - (pozoCuotas[SOCIEDAD] || 0), 0);
  const availableBbvaARS = Math.max(totalBbvaARS - usedBbvaARS - (pozoCuotas[BBVA] || 0), 0);
  const totalCajaDisponibleARS = unassignedPartnersARS - cuotasSociosWa + availableCreditARS + availableBbvaARS;

  const dateFormatted = new Date().toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' });

  // Ordenar socios por mayor aportante en Pesos (Líder primero)
  const sortedPartners = [...PARTNERS].sort((a, b) => (partnerArsTotals[b] || 0) - (partnerArsTotals[a] || 0));

  let maxARS = 0;
  sortedPartners.forEach(p => {
    if (partnerArsTotals[p] > maxARS) maxARS = partnerArsTotals[p];
  });

  const partnerLines = sortedPartners.map((p, index) => {
    const pArs = partnerArsTotals[p] || 0;
    const diffARS = Math.max(maxARS - pArs, 0);
    const isLeader = index === 0 && maxARS > 0;
    const isLevel = diffARS < 100;
    const icon = isLeader ? '👑' : (pArs > 0 ? '🔹' : '⚪');
    
    let statusStr = "";
    if (isLeader) {
      statusStr = `   └ _Máximo Aportante_`;
    } else if (isLevel) {
      statusStr = `   └ _Nivelado_`;
    } else {
      statusStr = `   └ _Falta igualar: $${formatNumber(Math.round(diffARS))}_`;
    }
    
    return `${icon} *${p}:* $${formatNumber(Math.round(pArs))}\n${statusStr}`;
  }).join('\n\n');

  let text = `🍺 *PACA BAR — CONTROL DE APORTES*\n`;
  text += `📅 _Reporte al ${dateFormatted}_\n`;
  text += `───────────────────────\n`;
  text += `📊 *RESUMEN GLOBAL*\n`;
  text += `• Total Recaudado: *$${formatNumber(Math.round(totalARS))}*\n`;
  text += `• Total Pagos a Obra: *$${formatNumber(Math.round(totalPaidARS))}*\n`;
  text += `• Saldo Disponible en Caja: *$${formatNumber(Math.round(totalCajaDisponibleARS))}*\n`;
  text += `  └ _(Crédito Sociedad: $${formatNumber(Math.round(availableCreditARS))} | BBVA: $${formatNumber(Math.round(availableBbvaARS))} | Caja Socios: $${formatNumber(Math.round(unassignedPartnersARS - cuotasSociosWa))})_\n`;
  text += `• Acumulado USD Ref.: *USD ${formatNumber(Math.round(totalUSD))}*\n\n`;
  text += `👥 *ESTADO POR SOCIO*\n\n`;
  text += `${partnerLines}`;

  const url = `https://api.whatsapp.com/send?text=${encodeURIComponent(text)}`;
  window.open(url, '_blank');
}

// 19. RENDERIZAR GRÁFICOS E INDICADORES (CHART.JS & GANTT)
let partnerGoalChart = null;
let partnerChart = null;
let currencyChart = null;

function renderCharts() {
  const stats = state.partnerStats || {};
  const rateToday = state.dolarBlue.promedio || 1545;
  const targetBudget = state.targetBudget || 200000;

  // 1. KPIs
  let totalUSD = 0;
  let totalUSDDirect = 0;
  let totalARS = 0;
  let totalRateSum = 0;
  let rateCount = 0;

  state.transactions.forEach(tx => {
    const amt = parseFloat(tx.amount);
    const rate = parseFloat(tx.rate || 1);
    if (tx.currency === "USD") {
      totalUSDDirect += amt;
      totalUSD += amt;
    } else {
      const rateUsed = rate > 1 ? rate : rateToday;
      totalARS += amt;
      totalUSD += (amt / rateUsed);
      totalRateSum += rateUsed;
      rateCount++;
    }
  });

  const avgRate = rateCount > 0 ? Math.round(totalRateSum / rateCount) : rateToday;
  const progressPercent = Math.min((totalUSD / targetBudget) * 100, 100).toFixed(1);

  const kpiTotal = document.getElementById("kpi-total-recaudado");
  const kpiRate = document.getElementById("kpi-avg-rate");
  const kpiProg = document.getElementById("kpi-global-progress");

  if (kpiTotal) kpiTotal.textContent = `USD ${formatNumber(Math.round(totalUSD))}`;
  if (kpiRate) kpiRate.textContent = `$ ${formatNumber(avgRate)} ARS`;
  if (kpiProg) kpiProg.textContent = `${progressPercent}%`;

  if (typeof Chart === 'undefined') return;

  // Chart 1: Horizontal Bar Chart of Partner Progress vs $75M Goal in ARS
  const ctxGoal = document.getElementById("chart-partners-goal-bars");
  if (ctxGoal) {
    if (partnerGoalChart) partnerGoalChart.destroy();

    const partnerDataArs = PARTNERS.map(p => stats[p] ? Math.round(stats[p].totalArsValue || (stats[p].arsTotal + stats[p].arsEquivOfUsd)) : 0);
    const goalDataArs = PARTNERS.map(() => TARGET_PER_PARTNER);

    partnerGoalChart = new Chart(ctxGoal, {
      type: 'bar',
      data: {
        labels: PARTNERS,
        datasets: [
          {
            label: 'Aportado ($ARS)',
            data: partnerDataArs,
            backgroundColor: '#818cf8',
            borderRadius: 6
          },
          {
            label: 'Meta por Socio ($75.000.000 ARS)',
            data: goalDataArs,
            backgroundColor: 'rgba(255, 255, 255, 0.06)',
            borderColor: 'rgba(255, 255, 255, 0.15)',
            borderWidth: 1,
            borderRadius: 6
          }
        ]
      },
      options: {
        indexAxis: 'y',
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          x: {
            max: TARGET_PER_PARTNER,
            ticks: { color: '#94a3b8', font: { family: 'Outfit' }, callback: (v) => `$${formatNumber(v)}` },
            grid: { color: 'rgba(255,255,255,0.05)' }
          },
          y: {
            ticks: { color: '#94a3b8', font: { family: 'Outfit', weight: '600' } },
            grid: { display: false }
          }
        },
        plugins: {
          legend: { position: 'top', labels: { color: '#94a3b8', font: { family: 'Outfit' } } },
          tooltip: {
            callbacks: {
              label: (ctx) => ` ${ctx.dataset.label}: $${formatNumber(ctx.raw)} ARS (${((ctx.raw / TARGET_PER_PARTNER)*100).toFixed(1)}%)`
            }
          }
        }
      }
    });
  }

  // Chart 2: Partner Ring Chart (Anillo por Socio)
  const ctxPartner = document.getElementById("chart-partners-ring");
  if (ctxPartner) {
    if (partnerChart) partnerChart.destroy();
    
    const partnerData = PARTNERS.map(p => stats[p] ? parseFloat(stats[p].totalUsdValue.toFixed(2)) : 0);
    
    partnerChart = new Chart(ctxPartner, {
      type: 'doughnut',
      data: {
        labels: PARTNERS,
        datasets: [{
          data: partnerData,
          backgroundColor: ['#818cf8', '#34d399', '#fbbf24', '#f472b6'],
          borderWidth: 2,
          borderColor: '#161e31'
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { position: 'bottom', labels: { color: '#94a3b8', font: { family: 'Outfit', size: 12 } } },
          tooltip: {
            callbacks: {
              label: (ctx) => ` ${ctx.label}: USD ${formatNumber(ctx.raw)}`
            }
          }
        },
        cutout: '68%'
      }
    });
  }

  // Chart 3: Currency Doughnut (Anillo de Monedas)
  const ctxCurrency = document.getElementById("chart-currency-doughnut");
  if (ctxCurrency) {
    if (currencyChart) currencyChart.destroy();

    const arsInUsd = totalARS / rateToday;

    currencyChart = new Chart(ctxCurrency, {
      type: 'doughnut',
      data: {
        labels: ['Dólares Directos (USD)', 'Pesos Convertidos (ARS equiv.)'],
        datasets: [{
          data: [parseFloat(totalUSDDirect.toFixed(2)), parseFloat(arsInUsd.toFixed(2))],
          backgroundColor: ['#10b981', '#6366f1'],
          borderWidth: 2,
          borderColor: '#161e31'
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { position: 'bottom', labels: { color: '#94a3b8', font: { family: 'Outfit', size: 12 } } },
          tooltip: {
            callbacks: {
              label: (ctx) => ` ${ctx.label}: USD ${formatNumber(ctx.raw)}`
            }
          }
        },
        cutout: '68%'
      }
    });
  }

  // GANTT / TIMELINE DE AVANCE DE OBRA POR FASES
  renderGanttPhases(rateToday);
}

// 20. RENDERIZAR TIMELINE GANTT DE FASES Y TAREAS DE OBRA
function renderGanttPhases(rateToday) {
  const container = document.getElementById("gantt-phases-list");
  const overallBadge = document.getElementById("gantt-overall-badge");
  if (!container) return;

  container.innerHTML = "";

  const isAdmin = window.AppStorage.isAdmin();
  const tasks = window.AppStorage.getProjectTasks() || [];

  // Fases definidas
  const PHASES = [
    "Fase 1: Obra Civil y Estructuras",
    "Fase 2: Insonorización, Pisos y Climatización",
    "Fase 3: Equipamiento de Frío y Cocina",
    "Fase 4: Tecnología, Audio, Luces y POS",
    "Fase 5: Mobiliario, Ambientación y Apertura"
  ];

  let totalTasksCount = tasks.length;
  let totalProgressSum = 0;

  tasks.forEach(t => { totalProgressSum += (t.progress || 0); });

  const globalPhysicalPct = totalTasksCount > 0 ? (totalProgressSum / totalTasksCount).toFixed(1) : 0;
  if (overallBadge) overallBadge.textContent = `🏗️ ${globalPhysicalPct}% Avance Físico Real`;

  PHASES.forEach((phaseName, index) => {
    const phaseTasks = tasks.filter(t => t.phase === phaseName);
    
    let phaseProgressSum = 0;
    phaseTasks.forEach(t => { phaseProgressSum += (t.progress || 0); });
    const phasePct = phaseTasks.length > 0 ? (phaseProgressSum / phaseTasks.length).toFixed(1) : 0;

    let statusText = "Pendiente";
    let statusBg = "rgba(255,255,255,0.06)";
    let statusColor = "var(--text-muted)";
    let barColor = "var(--primary-light)";

    if (parseFloat(phasePct) >= 100) {
      statusText = "✅ Completado";
      statusBg = "rgba(16,185,129,0.15)";
      statusColor = "#34d399";
      barColor = "var(--success)";
    } else if (parseFloat(phasePct) > 0) {
      statusText = "⚡ En Ejecución";
      statusBg = "rgba(99,102,241,0.15)";
      statusColor = "var(--primary-light)";
      barColor = "linear-gradient(90deg, #6366f1 0%, #34d399 100%)";
    }

    const card = document.createElement("div");
    card.style.cssText = "background:rgba(255,255,255,0.03); border:1px solid var(--border-color); border-radius:14px; padding:18px;";
    
    // Tareas HTML
    let tasksHtml = "";
    if (phaseTasks.length === 0) {
      tasksHtml = `<div style="font-size:0.8rem; color:var(--text-muted); padding:6px 0;">Sin tareas registradas en esta fase aún.</div>`;
    } else {
      phaseTasks.forEach(t => {
        const isDone = t.progress >= 100;
        const adminControls = isAdmin ? `
          <div style="display:flex; align-items:center; gap:8px; margin-top:8px; flex-wrap:wrap;">
            <button onclick="changeTaskProgress('${t.id}', Math.max(0, parseInt('${t.progress}',10) - 10))" style="background:rgba(255,255,255,0.08); border:1px solid var(--border-color); color:#fff; padding:3px 8px; border-radius:6px; font-size:0.75rem; cursor:pointer;" title="Restar 10%">-10%</button>
            <input type="range" min="0" max="100" step="10" value="${t.progress}" onchange="changeTaskProgress('${t.id}', this.value)" style="flex:1; min-width:90px; accent-color:var(--primary-light); cursor:pointer;">
            <button onclick="changeTaskProgress('${t.id}', Math.min(100, parseInt('${t.progress}',10) + 10))" style="background:rgba(255,255,255,0.08); border:1px solid var(--border-color); color:#fff; padding:3px 8px; border-radius:6px; font-size:0.75rem; cursor:pointer;" title="Sumar 10%">+10%</button>
            <button onclick="changeTaskProgress('${t.id}', 100)" style="background:${t.progress===100?'var(--success)':'rgba(16,185,129,0.2)'}; border:none; color:${t.progress===100?'#fff':'#34d399'}; padding:3px 8px; border-radius:6px; font-size:0.75rem; cursor:pointer; font-weight:600;">100%</button>
            <button onclick="removeProjectTask('${t.id}')" style="background:none; border:none; color:#f87171; cursor:pointer; font-size:0.85rem; margin-left:auto;" title="Eliminar tarea">🗑️</button>
          </div>
        ` : '';

        tasksHtml += `
          <div style="background:rgba(0,0,0,0.2); border:1px solid rgba(255,255,255,0.05); border-radius:8px; padding:10px 12px; margin-top:8px;">
            <div style="display:flex; justify-content:space-between; align-items:center; font-size:0.85rem; flex-wrap:wrap; gap:6px;">
              <span style="color:${isDone ? '#34d399' : 'var(--text-main)'}; font-weight:500;">
                ${isDone ? '✅' : '📌'} ${t.name}
              </span>
              <strong style="font-size:0.82rem; color:${isDone ? '#34d399' : 'var(--primary-light)'}">${t.progress}%</strong>
            </div>
            <div style="height:5px; background:rgba(255,255,255,0.08); border-radius:4px; overflow:hidden; margin-top:6px;">
              <div style="width:${t.progress}%; height:100%; background:${isDone ? 'var(--success)' : 'var(--primary-light)'}; transition:width 0.3s ease;"></div>
            </div>
            ${adminControls}
          </div>
        `;
      });
    }

    card.innerHTML = `
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px; flex-wrap:wrap; gap:6px;">
        <div style="font-weight:700; font-size:1rem; color:var(--text-main); display:flex; align-items:center; gap:8px;">
          <span style="display:inline-flex; align-items:center; justify-content:center; width:26px; height:26px; background:rgba(99,102,241,0.2); color:var(--primary-light); border-radius:50%; font-size:0.8rem;">${index + 1}</span>
          ${phaseName}
        </div>
        <span style="font-size:0.78rem; padding:4px 12px; border-radius:20px; background:${statusBg}; color:${statusColor}; font-weight:600;">
          ${statusText} (${phasePct}%)
        </span>
      </div>

      <!-- Barra de Fase -->
      <div style="height:10px; background:rgba(255,255,255,0.06); border-radius:6px; overflow:hidden; margin:10px 0 14px 0;">
        <div style="width:${phasePct}%; height:100%; background:${barColor}; transition:width 0.5s ease; border-radius:6px;"></div>
      </div>

      <!-- Desglose de Tareas -->
      <div style="margin-top:10px;">
        <div style="font-size:0.75rem; color:var(--text-muted); text-transform:uppercase; letter-spacing:0.05em; margin-bottom:4px;">
          Tareas y Trabajos de esta Fase (${phaseTasks.length}):
        </div>
        ${tasksHtml}
      </div>
    `;
    container.appendChild(card);
  });
}

// Helpers globales para actualizar o eliminar tareas desde la interfaz
window.changeTaskProgress = function(id, progress) {
  if (!window.AppStorage.isAdmin()) return;
  window.AppStorage.updateProjectTaskProgress(id, progress);
  renderCharts();
  toast(`Avance de tarea actualizado a ${progress}%`);
};

window.removeProjectTask = function(id) {
  if (!window.AppStorage.isAdmin()) return;
  if (confirm("¿Seguro que deseas eliminar esta tarea de obra?")) {
    window.AppStorage.deleteProjectTask(id);
    renderCharts();
    toast("Tarea eliminada.");
  }
};
