/**
 * SDK JS da API pública do Comando1.
 * ESM puro, sem dependências — funciona no navegador e no Node 18+ (fetch nativo).
 *
 *   import { ComandoApi } from "../_shared/comando-api.js";
 *   const api = new ComandoApi({ apiKey: "cmd_live_..." });
 *   const me = await api.me();
 *   const clientes = await api.customers.list({ status: "ativo" });
 *   const todos = await api.customers.listAll();           // pagina sozinho
 *   const filial = api.withCompany("uuid");                // multi-empresa
 *
 * Base URL padrão: https://api.comando.one/v1 (produção; o gateway injeta a anon key).
 */

export class ComandoApiError extends Error {
  constructor(status, body, method, path) {
    super(`${method} ${path} → ${status}: ${body?.error ?? JSON.stringify(body)}`);
    this.name = "ComandoApiError";
    this.status = status;
    this.body = body;
  }
}

function qs(params) {
  if (!params) return "";
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== "") u.set(k, String(v));
  }
  const s = u.toString();
  return s ? `?${s}` : "";
}

let _autoCounter = 0;
function genIdemKey() {
  // navegador moderno e Node 19+ têm crypto.randomUUID
  try { return `auto-${crypto.randomUUID()}`; } catch { return `auto-${Date.now()}-${_autoCounter++}`; }
}

export class ComandoApi {
  /** @param {{apiKey:string, baseUrl?:string, companyId?:string, autoIdempotency?:boolean}} opts */
  constructor({ apiKey, baseUrl = "https://api.comando.one/v1", companyId, autoIdempotency = false } = {}) {
    if (!apiKey) throw new Error("apiKey é obrigatório (cmd_live_...).");
    this.apiKey = apiKey;
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.companyId = companyId || null;
    this.autoIdempotency = autoIdempotency;
    this._bindResources();
  }

  /** Clona o client fixando uma empresa (header X-Company-Id). */
  withCompany(companyId) {
    return new ComandoApi({ apiKey: this.apiKey, baseUrl: this.baseUrl, companyId, autoIdempotency: this.autoIdempotency });
  }

  /** Requisição genérica. opts: { body, idempotencyKey, companyId, raw } */
  async request(method, path, opts = {}) {
    const headers = { "x-api-key": this.apiKey, "Content-Type": "application/json" };
    const company = opts.companyId ?? this.companyId;
    if (company) headers["X-Company-Id"] = company;
    let idem = opts.idempotencyKey;
    if (!idem && this.autoIdempotency && method === "POST") idem = genIdemKey();
    if (idem) headers["Idempotency-Key"] = idem;

    const init = { method, headers };
    if (opts.body !== undefined) init.body = JSON.stringify(opts.body);

    const res = await fetch(`${this.baseUrl}${path}`, init);
    const text = await res.text();
    let body = null;
    try { body = text ? JSON.parse(text) : null; } catch { body = { raw: text }; }

    if (opts.raw) return { status: res.status, body, replayed: res.headers.get("idempotent-replayed") === "true" };
    if (!res.ok) throw new ComandoApiError(res.status, body, method, path);
    return body;
  }

  get(path, opts)        { return this.request("GET", path, opts); }
  post(path, body, opts)  { return this.request("POST", path, { ...opts, body }); }
  patch(path, body, opts) { return this.request("PATCH", path, { ...opts, body }); }
  put(path, body, opts)   { return this.request("PUT", path, { ...opts, body }); }
  delete(path, opts)      { return this.request("DELETE", path, opts); }

  /** Paginação automática: itera ?page= até cobrir meta.total. Retorna array achatado. */
  async listAll(path, params = {}, opts = {}) {
    const perPage = params.per_page ?? 100;
    let page = 1, all = [], total = Infinity;
    while (all.length < total) {
      const r = await this.get(`${path}${qs({ ...params, page, per_page: perPage })}`, opts);
      const data = r.data ?? [];
      all = all.concat(data);
      total = r.meta?.total ?? all.length;
      if (data.length === 0) break;
      page++;
      if (page > 1000) break; // trava de segurança
    }
    return all;
  }

  // -------------------------------------------------------------------------
  // Namespaces por recurso (cobertura total da API)
  // -------------------------------------------------------------------------
  _bindResources() {
    const g = this;
    const crud = (base, { create = true, update = true, del = true } = {}) => ({
      list:   (params, opts) => g.get(`${base}${qs(params)}`, opts),
      listAll:(params, opts) => g.listAll(base, params, opts),
      get:    (id, opts) => g.get(`${base}/${id}`, opts),
      ...(create ? { create: (data, opts) => g.post(base, data, opts) } : {}),
      ...(update ? { update: (id, data, opts) => g.patch(`${base}/${id}`, data, opts) } : {}),
      ...(del ? { delete: (id, opts) => g.delete(`${base}/${id}`, opts) } : {}),
    });

    this.companies = {
      list: (opts) => g.get("/companies", opts),
      get:  (id, opts) => g.get(`/companies/${id}`, opts),
    };

    this.customers = {
      ...crud("/customers"),
      invoices:  (id, params, opts) => g.get(`/customers/${id}/invoices${qs(params)}`, opts),
      contracts: (id, params, opts) => g.get(`/customers/${id}/contracts${qs(params)}`, opts),
      proposals: (id, params, opts) => g.get(`/customers/${id}/proposals${qs(params)}`, opts),
      addresses: {
        list:   (cid, opts) => g.get(`/customers/${cid}/addresses`, opts),
        create: (cid, data, opts) => g.post(`/customers/${cid}/addresses`, data, opts),
        update: (cid, aid, data, opts) => g.patch(`/customers/${cid}/addresses/${aid}`, data, opts),
        delete: (cid, aid, opts) => g.delete(`/customers/${cid}/addresses/${aid}`, opts),
      },
      contacts: {
        list:   (cid, opts) => g.get(`/customers/${cid}/contacts`, opts),
        create: (cid, data, opts) => g.post(`/customers/${cid}/contacts`, data, opts),
        update: (cid, kid, data, opts) => g.patch(`/customers/${cid}/contacts/${kid}`, data, opts),
        delete: (cid, kid, opts) => g.delete(`/customers/${cid}/contacts/${kid}`, opts),
      },
      // Cartões salvos (C6 e Pagar.me): só exibição, nunca o número.
      cards: {
        list:   (cid, opts) => g.get(`/customers/${cid}/cards`, opts),
        delete: (cid, cardId, opts) => g.delete(`/customers/${cid}/cards/${cardId}`, opts),
      },
    };

    this.suppliers = {
      ...crud("/suppliers"),
      paymentMethods: {
        list:   (sid, opts) => g.get(`/suppliers/${sid}/payment-methods`, opts),
        create: (sid, data, opts) => g.post(`/suppliers/${sid}/payment-methods`, data, opts),
        update: (sid, mid, data, opts) => g.patch(`/suppliers/${sid}/payment-methods/${mid}`, data, opts),
        delete: (sid, mid, opts) => g.delete(`/suppliers/${sid}/payment-methods/${mid}`, opts),
      },
    };

    this.services = crud("/services");
    this.expenses = crud("/expenses");

    this.proposals = {
      ...crud("/proposals"),
      send: (id, opts) => g.post(`/proposals/${id}/send`, undefined, opts),
    };
    this.contracts = {
      ...crud("/contracts"),
      pause:  (id, opts) => g.post(`/contracts/${id}/pause`, {}, opts),
      resume: (id, opts) => g.post(`/contracts/${id}/resume`, {}, opts),
      // mode: "extra" (padrão, avulsa e repetível) | "cycle" (antecipa o ciclo) | "skip"
      generateInvoices:   (id, data, opts) => g.post(`/contracts/${id}/generate-invoices`, data ?? {}, opts),
      // Pix Automático: estado da autorização e link que o pagador abre para autorizar o débito.
      pixAutomatico:      (id, opts) => g.get(`/contracts/${id}/pix-automatico`, opts),
      pixAutomaticoLink:  (id, opts) => g.post(`/contracts/${id}/pix-automatico`, {}, opts),
      readjustments:      (id, opts) => g.get(`/contracts/${id}/readjustments`, opts),
      applyReadjustment:  (id, data, opts) => g.post(`/contracts/${id}/readjustments`, data, opts),
      readjustmentsDue:   (params, opts) => g.get(`/contracts/readjustments/due${qs(params)}`, opts),
      revertReadjustment: (id, readjustmentId, opts) => g.delete(`/contracts/${id}/readjustments/${readjustmentId}`, opts),
    };

    this.invoices = {
      list:   (params, opts) => g.get(`/invoices${qs(params)}`, opts),
      listAll:(params, opts) => g.listAll("/invoices", params, opts),
      get:    (id, opts) => g.get(`/invoices/${id}`, opts),
      create: (data, opts) => g.post("/invoices", data, opts),
      // Corrige o cabeçalho (status, title) sem apagar a fatura. Cancelar é `cancel`;
      // o vencimento mora na parcela, não aqui.
      update: (id, data, opts) => g.patch(`/invoices/${id}`, data, opts),
      cancel: (id, opts) => g.patch(`/invoices/${id}/cancel`, {}, opts),
      delete: (id, opts) => g.delete(`/invoices/${id}`, opts),
      // Segunda via por e-mail agora. Sem `to`, vai ao e-mail do cliente.
      send:   (id, data, opts) => g.post(`/invoices/${id}/send`, data ?? {}, opts),
      // Cobrança automática nas parcelas em aberto — fatura criada pela API nasce desligada.
      setAutoSend: (id, data, opts) => g.patch(`/invoices/${id}/auto-send`, data ?? {}, opts),
      // Parcelas (não confundir com `charges`, a cobrança do gateway) e baixa/estorno.
      listCharges:          (id, opts) => g.get(`/invoices/${id}/charges`, opts),
      settleCharge:         (id, chargeId, data, opts) => g.post(`/invoices/${id}/charges/${chargeId}/pay`, data ?? {}, opts),
      listChargePayments:   (id, chargeId, opts) => g.get(`/invoices/${id}/charges/${chargeId}/payments`, opts),
      reverseChargePayment: (id, chargeId, paymentId, opts) => g.delete(`/invoices/${id}/charges/${chargeId}/payments/${paymentId}`, opts),
    };

    this.purchaseInvoices = {
      list:   (params, opts) => g.get(`/purchase-invoices${qs(params)}`, opts),
      listAll:(params, opts) => g.listAll("/purchase-invoices", params, opts),
      get:    (id, opts) => g.get(`/purchase-invoices/${id}`, opts),
      create: (data, opts) => g.post("/purchase-invoices", data, opts),
      cancel: (id, opts) => g.patch(`/purchase-invoices/${id}/cancel`, {}, opts),
      delete: (id, opts) => g.delete(`/purchase-invoices/${id}`, opts),
      // baixa manual de uma parcela (não move dinheiro no banco — para isso, payouts)
      pay:    (id, data, opts) => g.post(`/purchase-invoices/${id}/pay`, data, opts),
    };

    this.charges = {
      list:   (params, opts) => g.get(`/charges${qs(params)}`, opts),
      listAll:(params, opts) => g.listAll("/charges", params, opts),
      get:    (id, opts) => g.get(`/charges/${id}`, opts),
      create: (data, opts) => g.post("/charges", data, opts),
      cancel: (id, opts) => g.delete(`/charges/${id}`, opts),
      refund: (id, opts) => g.post(`/charges/${id}/refund`, undefined, opts),
      pdf:    (id, opts) => g.get(`/charges/${id}/pdf`, opts), // 202 + retry_after_seconds enquanto o banco processa
      confirm: (id, opts) => g.post(`/charges/${id}/confirm`, undefined, opts), // Pix estático: marca pago + dispara charge.paid
      // Cartão do C6: sessão aberta NO SERVIDOR; o navegador cifra o cartão com o SDK do C6 e o hash volta em
      // charges.create({ method: "credit_card", card: { session_id, card_hash, save } }). Ou card_id (cartão salvo).
      createCardSession: (data, opts) => g.post("/card-sessions", data, opts),
    };

    // Agenda de recebíveis: o cartão vendido que o banco ainda não liberou — taxa (fee), líquido
    // (net_amount) e data (settlement_date), ao vivo no C6 Pay e na Pagar.me. Sem paginação.
    // Filtros: { provider: "c6bank" | "pagarme", charge_id, invoice_id }.
    this.receivables = {
      list: (params, opts) => g.get(`/receivables${qs(params)}`, opts),
    };

    this.payouts = {
      list:   (params, opts) => g.get(`/payouts${qs(params)}`, opts),
      listAll:(params, opts) => g.listAll("/payouts", params, opts),
      get:    (id, opts) => g.get(`/payouts/${id}`, opts),
      create: (data, opts) => g.post("/payouts", data, opts),
      cancel: (id, opts) => g.post(`/payouts/${id}/cancel`, undefined, opts),
      sync:   (id, opts) => g.post(`/payouts/${id}/sync`, undefined, opts),
    };

    // Split de Pagamentos / Repasse a fornecedores
    this.split = {
      rules: crud("/split-rules"),
      executions: {
        list:    (params, opts) => g.get(`/split-executions${qs(params)}`, opts),
        listAll: (params, opts) => g.listAll("/split-executions", params, opts),
        get:     (id, opts) => g.get(`/split-executions/${id}`, opts),
        reverse: (id, opts) => g.post(`/split-executions/${id}/reverse`, undefined, opts),
      },
      items: {
        release: (id, opts) => g.post(`/split-items/${id}/release`, undefined, opts),
      },
    };

    // Parcerias: caixa compartilhado com parceiro que não é sócio (o cálculo é do servidor)
    this.parcerias = {
      list:    (params, opts) => g.get(`/parcerias${qs(params)}`, opts),
      listAll: (params, opts) => g.listAll("/parcerias", params, opts),
      get:     (id, opts) => g.get(`/parcerias/${id}`, opts),
      create:  (data, opts) => g.post("/parcerias", data, opts),
      update:  (id, data, opts) => g.patch(`/parcerias/${id}`, data, opts),
      close:   (id, opts) => g.delete(`/parcerias/${id}`, opts),
      lancamentos: {
        list:    (id, params, opts) => g.get(`/parcerias/${id}/lancamentos${qs(params)}`, opts),
        create:  (id, data, opts) => g.post(`/parcerias/${id}/lancamentos`, data, opts),
        reverse: (id, lancamentoId, motivo, opts) => g.post(`/parcerias/${id}/lancamentos/${lancamentoId}/estornar`, { motivo }, opts),
      },
      retiradas: {
        create:       (id, data, opts) => g.post(`/parcerias/${id}/retiradas`, data, opts),
        resolverNota: (id, lancamentoId, data, opts) => g.post(`/parcerias/${id}/retiradas/${lancamentoId}/nota`, data, opts),
        // várias contas numa transação só: { participante_id, data, contas: [{ bank_account_id, valor }], pelo_banco? }
        createLote:   (id, data, opts) => g.post(`/parcerias/${id}/retiradas/lote`, data, opts),
        // de quais contas sai `valor`, zerando primeiro as de menor saldo da parceria (não grava)
        sugestao:     (id, valor, opts) => g.get(`/parcerias/${id}/retiradas/sugestao${qs({ valor })}`, opts),
      },
      vinculos: {
        list:   (id, opts) => g.get(`/parcerias/${id}/vinculos`, opts),
        create: (id, data, opts) => g.post(`/parcerias/${id}/vinculos`, data, opts),
        delete: (id, vinculoId, opts) => g.delete(`/parcerias/${id}/vinculos/${vinculoId}`, opts),
        previa:    (id, params, opts) => g.get(`/parcerias/${id}/vinculos/previa${qs(params)}`, opts),
        antecipar: (id, vinculoId, desde, opts) => g.patch(`/parcerias/${id}/vinculos/${vinculoId}`, { desde }, opts),
      },
      updateParticipantes: (id, participantes, opts) => g.patch(`/parcerias/${id}/participantes`, { participantes }, opts),
      updateSaldoInicial:  (id, data, opts) => g.patch(`/parcerias/${id}/saldo-inicial`, data, opts),
      empresas: {
        upsert: (id, data, opts) => g.post(`/parcerias/${id}/empresas`, data, opts),
        delete: (id, empresaId, opts) => g.delete(`/parcerias/${id}/empresas/${empresaId}`, opts),
      },
      prestacaoDeContas: (id, competencia, opts) =>
        g.get(`/parcerias/${id}/prestacao-de-contas${competencia ? qs({ competencia }) : ""}`, opts),
      // compensação: parte de um participante que passa para outro; quem cede aceita ou recusa
      compensacoes: {
        list:      (id, params, opts) => g.get(`/parcerias/${id}/compensacoes${qs(params)}`, opts),
        create:    (id, data, opts) => g.post(`/parcerias/${id}/compensacoes`, data, opts),
        responder: (id, compensacaoId, data, opts) => g.post(`/parcerias/${id}/compensacoes/${compensacaoId}/responder`, data, opts),
        cancel:    (id, compensacaoId, opts) => g.post(`/parcerias/${id}/compensacoes/${compensacaoId}/cancelar`, {}, opts),
      },
      // retiradas pedidas pelo parceiro no portal: a chave age como a gestora (pedir é só pelo portal)
      solicitacoesRetirada: {
        list:     (id, params, opts) => g.get(`/parcerias/${id}/solicitacoes-retirada${qs(params)}`, opts),
        aceite:   (id, solicitacaoId, data, opts) => g.post(`/parcerias/${id}/solicitacoes-retirada/${solicitacaoId}/aceite`, data, opts),
        recusar:  (id, solicitacaoId, data, opts) => g.post(`/parcerias/${id}/solicitacoes-retirada/${solicitacaoId}/recusar`, data, opts),
        cancel:   (id, solicitacaoId, opts) => g.post(`/parcerias/${id}/solicitacoes-retirada/${solicitacaoId}/cancelar`, {}, opts),
        executar: (id, solicitacaoId, data, opts) => g.post(`/parcerias/${id}/solicitacoes-retirada/${solicitacaoId}/executar`, data, opts),
      },
    };

    this.nfse = {
      list:   (params, opts) => g.get(`/nfse${qs(params)}`, opts),
      get:    (id, opts) => g.get(`/nfse/${id}`, opts),
      // args opcionais: { competencia: "AAAA-MM-DD", discriminacao }. emit(id, opts) antigo continua valendo.
      emit:   (invoiceId, args, opts) => {
        const ehOpts = args && !("competencia" in args) && !("discriminacao" in args) &&
          Object.keys(args).some((k) => ["idempotencyKey", "companyId", "raw", "body"].includes(k));
        if (ehOpts) return g.post("/nfse", { invoice_id: invoiceId }, args);
        return g.post("/nfse", { invoice_id: invoiceId, ...(args ?? {}) }, opts);
      },
      cancel: (id, { motivo, justificativa }, opts) => g.patch(`/nfse/${id}/cancel`, { motivo, justificativa }, opts),
      sync:   (id, opts) => g.post(`/nfse/${id}/sync`, {}, opts),
      files:  (id, opts) => g.get(`/nfse/${id}/files`, opts),
    };

    this.finance = {
      ledger:         (params, opts) => g.get(`/finance/ledger${qs(params)}`, opts),
      natures:        (params, opts) => g.get(`/finance/natures${qs(params)}`, opts),
      createMovement: (data, opts) => g.post("/finance/movements", data, opts),
      deleteMovement: (id, opts) => g.delete(`/finance/movements/${id}`, opts),
    };

    this.lookups = {
      costCenters:      (params, opts) => g.get(`/cost-centers${qs(params)}`, opts),
      paymentConditions:(params, opts) => g.get(`/payment-conditions${qs(params)}`, opts),
      serviceUnits:     (params, opts) => g.get(`/service-units${qs(params)}`, opts),
      paymentMethods:   (params, opts) => g.get(`/payment-methods${qs(params)}`, opts),       // recebimento (AR)
      paymentMethodsAp: (params, opts) => g.get(`/payment-methods/ap${qs(params)}`, opts),     // pagamento (AP)
    };

    this.bankAccounts = {
      list: (params, opts) => g.get(`/bank-accounts${qs(params)}`, opts),
      get:  (id, opts) => g.get(`/bank-accounts/${id}`, opts),
    };

    // Estes três não têm GET /{id} na API — por isso não usam `crud` (que geraria um `get`
    // fadado a 404).
    const semGet = (base) => ({
      list:    (params, opts) => g.get(`${base}${qs(params)}`, opts),
      listAll: (params, opts) => g.listAll(base, params, opts),
      create:  (data, opts) => g.post(base, data, opts),
      update:  (id, data, opts) => g.patch(`${base}/${id}`, data, opts),
      delete:  (id, opts) => g.delete(`${base}/${id}`, opts),
    });
    this.serviceCategories = semGet("/service-categories");
    this.costCenters       = semGet("/cost-centers");
    this.reminders         = semGet("/reminders");

    this.reports = {
      agingActions:     (params, opts) => g.get(`/reports/aging-actions${qs(params)}`, opts),
      cashflowForecast: (params, opts) => g.get(`/reports/cashflow-forecast${qs(params)}`, opts),
    };

    this.audit = {
      timeline: (params, opts) => g.get(`/audit/timeline${qs(params)}`, opts),
    };

    this.documents = {
      // Procura anexos já enviados (search = trecho do nome; entity_type/entity_id).
      list:    (params, opts) => g.get(`/documents${qs(params)}`, opts),
      analyze: (data, opts) => g.post("/documents/analyze", data, opts),
    };

    this.marketIndices = {
      get: (params, opts) => g.get(`/market-indices${qs(params)}`, opts),
    };

    // Módulos operacionais: caixa de entrada, conciliação, cartão, DDA, recorrentes, insumos
    // e notificações. Leitura desde 2026-09-01; as escritas (status, conciliar/desfazer,
    // triagem, CRUD de insumos, marcar lida) vieram depois, cada uma com guarda própria.
    const leitura = (base) => ({
      list:    (params, opts) => g.get(`${base}${qs(params)}`, opts),
      listAll: (params, opts) => g.listAll(base, params, opts),
      get:     (id, opts) => g.get(`${base}/${id}`, opts),
    });

    this.inbox = {
      messages: {
        ...leitura("/inbox/messages"),
        // `recebido` reprocessa (limpando o erro anterior); `ignorado` arquiva.
        setStatus: (id, status, opts) => g.patch(`/inbox/messages/${id}/status`, { status }, opts),
      },
      documents: leitura("/inbox/documents"),
    };

    this.reconciliation = {
      entries: leitura("/reconciliation/entries"),
      periods: leitura("/reconciliation/periods"),
      // Conciliar um lançamento do extrato (ação/alvo/payload: ver a OpenAPI) e desfazer.
      resolve: (entryId, body, opts) => g.post(`/reconciliation/entries/${entryId}/resolve`, body, opts),
      unmatch: (matchId, opts) => g.delete(`/reconciliation/matches/${matchId}`, opts),
    };

    this.cardStatements = leitura("/card-statements");

    this.ddaBoletos = {
      ...leitura("/dda-boletos"),
      // `ignore` arquiva; `reopen` devolve à fila. ⚠️ `reopen` NÃO restaura o estado
      // anterior — devolve à fila. Guarde o match_status original se for reverter.
      triage: (id, action, note, opts) =>
        g.post(`/dda-boletos/${id}/triage`, note ? { action, note } : { action }, opts),
    };

    const statusRecorrente = (base) => ({
      ...leitura(base),
      // Só ativo ↔ pausado: regra finalizada é terminal.
      setStatus: (id, status, opts) => g.patch(`${base}/${id}/status`, { status }, opts),
    });
    this.recurringExpenses         = statusRecorrente("/recurring-expenses");
    this.recurringPurchaseInvoices = statusRecorrente("/recurring-purchase-invoices");

    this.insumos = {
      ...leitura("/insumos"),
      create: (data, opts) => g.post("/insumos", data, opts),
      update: (id, data, opts) => g.patch(`/insumos/${id}`, data, opts),
      delete: (id, opts) => g.delete(`/insumos/${id}`, opts),
    };

    this.notifications = {
      ...leitura("/notifications"),
      markRead: (id, read = true, opts) => g.patch(`/notifications/${id}/read`, { read }, opts),
    };

    // Mesma forma do SDK oficial: vários webhooks por empresa, cada um com seus eventos.
    // `payments` é a configuração única anterior (`/webhooks/payments`), que segue valendo.
    const webhookPagamentos = {
      get:    (opts) => g.get("/webhooks/payments", opts),
      set:    (data, opts) => g.put("/webhooks/payments", data, opts),
      delete: (opts) => g.delete("/webhooks/payments", opts),
    };
    this.webhooks = {
      list:   (params, opts) => g.get(`/webhooks${qs(params)}`, opts),
      get:    (id, opts) => g.get(`/webhooks/${id}`, opts),
      create: (data, opts) => g.post("/webhooks", data, opts), // o `secret` vem só nesta resposta
      update: (id, data, opts) => g.patch(`/webhooks/${id}`, data, opts),
      delete: (id, opts) => g.delete(`/webhooks/${id}`, opts),
      test:   (id, opts) => g.post(`/webhooks/${id}/test`, undefined, opts),
      events: (opts) => g.get("/webhooks/events", opts),
      deliveries: {
        list:      (params, opts) => g.get(`/webhooks/deliveries${qs(params)}`, opts),
        redeliver: (id, opts) => g.post(`/webhooks/deliveries/${id}/redeliver`, undefined, opts),
      },
      payments: webhookPagamentos,
      // Legado: antes `webhooks.set` era a configuração de pagamentos. Mantido para quem já usa.
      set: webhookPagamentos.set,
    };
  }

  // ---- Atalho de identidade ----
  me(opts) { return this.get("/me", opts); }

  // ---- Aliases legados (compatibilidade) ----
  listCustomers(q = "") { return this.get(`/customers${q}`); }
  createCustomer(data, opts) { return this.post("/customers", data, opts); }
  getCustomer(id) { return this.get(`/customers/${id}`); }
  deleteCustomer(id) { return this.delete(`/customers/${id}`); }
  addCustomerAddress(id, data) { return this.post(`/customers/${id}/addresses`, data); }
  createInvoice(data) { return this.post("/invoices", data); }
  cancelInvoice(id) { return this.patch(`/invoices/${id}/cancel`, {}); }
  createCharge(data, opts) { return this.post("/charges", data, opts); }
  getCharge(id) { return this.get(`/charges/${id}`); }
  financeNatures() { return this.get("/finance/natures"); }
  paymentMethods() { return this.get("/payment-methods"); }
}
