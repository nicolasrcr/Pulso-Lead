import type { VolumeStatus } from "./volume";
export class ApiError extends Error {
  constructor(public status: number, public code: string) { super(`${status} ${code}`); }
}
export interface TokenStore { get(): string | null; set(v: string | null): void }
export interface ApiOptions { baseUrl: string; fetch?: typeof fetch; store: TokenStore; onUnauthorized?: () => void }

export interface Me {
  user: { id: string; email: string; name: string; platformAdmin: boolean; avatarUrl?: string | null };
  memberships: { id: string; organizationId: string; projectId: string | null; role: string; status: "pending" | "approved"; capabilities: string[] }[];
  projects: { id: string; organizationId: string; name: string;identity?:{name:string;color:string}|null;ordersView?:"board"|"table"; overdueDays?: number; deliveryDays?: { transportadora: number; correios: number } }[];
  capabilities: Record<string, string[]>;
}

export interface DashSummary {
  orders: number; grossCents: number; paid: number; paidCents: number; delivered: number; lost: number; returned: number; overdue: number;
  rates: { conversionBps: number; deliveryBps: number; returnBps: number; lossBps: number; overdueBps: number };
}
export interface DashKpis { ticketCents: number; paidTicketCents: number; cycleDaysX10: number; pipelineCents: number; pipelineOrders: number }
export interface Retention { previous: number; retained: number; churned: number; newcomers: number; retentionBps: number; churnBps: number }
export interface LeadKpis { total: number; converted: number; lost: number; contacted: number; conversionBps: number; lostBps: number; avgResponseMinutes: number }
export interface Nps { responses: number; promoters: number; passives: number; detractors: number; nps: number }
export interface Lead {
  id: string; name: string; phone: string | null; email: string | null; source: string; status: string;
  affiliateId: string | null; orderId: string | null; firstContactAt: string | null; createdAt: string;
}
export interface Dashboard {
  range: { from: string; to: string }; scope: "project" | "all"; anyStale: boolean; total: DashSummary & { kpis: DashKpis };
  bySource: (DashSummary & { source: string })[];
  affiliates: { active: number; paidPerAffiliateCents: number; retention: Retention };
  leads: LeadKpis & { bySource: { source: string; total: number; converted: number }[] };
  satisfaction: Nps;
  byProject: (DashSummary & { projectId: string; name: string; refreshedAt: string | null; stale: boolean })[];
}

/** Endereço externo de uma rota da API: a base configurada (Edge Function) ou, sem ela, a própria origem. */
export const publicApiUrl = (path: string, base: string | undefined, origin: string) => `${base || origin}${path}`;

export interface CompareWindow { orders: number; grossCents: number; paid: number; paidCents: number; scheduled: number; frustrated: number }
export interface Attachment { id: string; kind: "image" | "audio"; mime: string; fileName: string; sizeBytes: number; createdAt: string; author?: string | null }
export interface CepInfo { cep: string; uf: string; city: string; district: string; street: string }
export interface CnpjInfo { cnpj: string; legalName: string; tradeName: string; status: string; active: boolean; zip: string; uf: string; city: string; district: string; street: string; number: string; complement: string; phone: string }
export interface Lookup<T> { data: T; source: string; cached: boolean; stale: boolean }

export function createApiClient(o: ApiOptions) {
  const doFetch = o.fetch ?? fetch;
  let projectId: string | null = null;
  // Leituras em andamento: ao trocar de projeto elas deixam de interessar e são canceladas de verdade.
  // Gravações nunca são abortadas: o servidor pode já ter confirmado.
  const inflightReads = new Set<AbortController>();

  async function raw(method: string, path: string, body?: unknown, key?:string): Promise<Response> {
    const binary = typeof Blob !== "undefined" && body instanceof Blob;
    const headers: Record<string, string> = body === undefined ? {} : { "content-type": binary ? (body as Blob).type : "application/json" };
    if (key) headers["idempotency-key"] = key;
    const token = o.store.get();
    if (token) headers.authorization = `Bearer ${token}`;
    if (projectId) headers["x-project-id"] = projectId;
    const ctl = method === "GET" ? new AbortController() : null;
    if (ctl) inflightReads.add(ctl);
    let res: Response;
    try {
      res = await doFetch(`${o.baseUrl}${path}`, { method, headers, body: body === undefined ? undefined : binary ? (body as Blob) : JSON.stringify(body), ...(ctl ? { signal: ctl.signal } : {}) });
    } finally { if (ctl) inflightReads.delete(ctl); }
    if (res.status === 401) { o.store.set(null); o.onUnauthorized?.(); }
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      throw new ApiError(res.status, data.error ?? "error");
    }
    return res;
  }
  async function call<T>(method: string, path: string, body?: unknown,key?:string): Promise<T> {
    const res = await raw(method, path, body,key);
    return (res.status === 204 ? undefined : await res.json()) as T;
  }

  const q = (o2: Record<string, string | undefined>) => {
    const p = new URLSearchParams(Object.entries(o2).filter(([, v]) => v !== undefined) as [string, string][]).toString();
    return p ? `?${p}` : "";
  };
  return {
    selectProject(id: string | null) {
      if (id !== projectId) { for (const c of inflightReads) c.abort(); inflightReads.clear(); }
      projectId = id;
    },
    get selectedProject() { return projectId; },
    async login(email: string, password: string) {
      const r = await call<{ token: string; expiresAt: string }>("POST", "/v1/auth/login", { email, password });
      o.store.set(r.token);
      return r;
    },
    async logout() { await call("POST", "/v1/auth/logout"); o.store.set(null); },
    register: (email: string, name: string, password: string) => call<{ id: string }>("POST", "/v1/auth/register", { email, name, password }),
    me: () => call<Me>("GET", "/v1/me"),
    projects: () => call<{ projects: { id: string; name: string }[] }>("GET", "/v1/projects"),
    dashboard: () => call<Dashboard>("GET", "/v1/dashboard"),
    leads: (status?: string) => call<{ items: Lead[] }>("GET", "/v1/leads" + q({ status })),
    createLead: (b: { name: string; phone?: string; email?: string; source?: string; affiliateId?: string }) => call<Lead>("POST", "/v1/leads", b),
    updateLead: (id: string, b: { status?: string; orderId?: string }) => call<Lead>("PATCH", `/v1/leads/${id}`, b),
    satisfaction: (orderId: string) => call<{ orderId: string; score: number; comment: string | null }>("GET", `/v1/orders/${orderId}/satisfaction`),
    rateOrder: (orderId: string, score: number, comment?: string) => call<{ orderId: string; score: number; comment: string | null }>("POST", `/v1/orders/${orderId}/satisfaction`, { score, ...(comment ? { comment } : {}) }),
    refreshDashboard: () => call<{ rows: number }>("POST", "/v1/dashboard/refresh"),
    kanban: (filters:Record<string,string>={}) => call<KanbanCounts>(filters.search?"POST":"GET",filters.search?"/v1/kanban/search":"/v1/kanban"+q(filters),filters.search?filters:undefined),
    volume: () => call<VolumeStatus>("GET", "/v1/volume"),
    createProject: (organizationId: string, name: string) => call<{ id: string }>("POST", "/v1/projects", { organizationId, name }),
    attachments: (orderId: string) => call<{ attachments: Attachment[] }>("GET", `/v1/orders/${orderId}/attachments`),
    uploadAttachment: (orderId: string, file: File) => call<Attachment>("POST", `/v1/orders/${orderId}/attachments?name=${encodeURIComponent(file.name)}`, file),
    async attachmentBlob(id: string) { return (await raw("GET", `/v1/attachments/${id}`)).blob(); },
    deleteAttachment: (id: string) => call<void>("DELETE", `/v1/attachments/${id}`),
    setDeliveryDays: (projectId2: string, d: { transportadora: number; correios: number }) => call<void>("PUT", `/v1/projects/${projectId2}/delivery-days`, d),
    setMyAvatar: (url: string | null) => call<void>("PUT", "/v1/me/avatar", { url }),
    tags: () => call<{ tags: TagSummary[] }>("GET", "/v1/tags"),
    renameTag: (from: string, to: string | null) => call<{ orders: number }>("POST", "/v1/tags/rename", { from, to }),
    setOverdueDays: (projectId2: string, days: number) => call<void>("PUT", `/v1/projects/${projectId2}/overdue-days`, { days }),
    lookupCep: (cep: string) => call<Lookup<CepInfo>>("GET", `/v1/lookup/cep/${encodeURIComponent(cep)}`),
    lookupCnpj: (cnpj: string) => call<Lookup<CnpjInfo>>("GET", `/v1/lookup/cnpj/${encodeURIComponent(cnpj)}`),

    // Download autenticado (CSV): o navegador não envia o Bearer em <a href>, então buscamos o texto e geramos o arquivo no cliente.
    async downloadOrders(filters:Record<string,string>){
      const res=await raw("POST","/v1/export/orders.csv",filters);
      return {filename:"pedidos.csv",text:await res.text()};
    },
    async download(path: string): Promise<{ filename: string; text: string }> {
      const res = await raw("GET", path);
      const m = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "");
      return { filename: m?.[1] ?? "export.csv", text: await res.text() };
    },

    // Pedidos
    orders: (cursor?: string, filters:Record<string,string>={}) => call<{ orders: OrderRow[]; nextCursor: string | null }>(filters.search?"POST":"GET",filters.search?"/v1/orders/search":`/v1/orders${q({ ...filters,cursor })}`,filters.search?{...filters,cursor}:undefined),
    contactPhone:(id:string)=>call<{phone:string}>("POST","/v1/orders/"+id+"/contact-phone"),
    updateTags:(id:string,tags:string[],previous:string[])=>call("PATCH","/v1/orders/"+id+"/tags",{tags,previous}),
    reportOrders:(cursor?:string,filters:Record<string,string>={})=>call<{orders:OrderRow[];nextCursor:string|null}>(filters.search?"POST":"GET",filters.search?"/v1/reports/orders/search":"/v1/reports/orders"+q({...filters,cursor}),filters.search?{...filters,cursor}:undefined),
    reportSummary: (filters:Record<string,string>) => call<{sent:number;pending:number;failed_delivery:number;frustrated:number;out_for_delivery:number;orders:number;paid:number;delivered:number;overdue:number;returned:number;sample:number;days:number|null;byUf:{uf:string|null;sample:number;days:number}[];byDay:{day:string;orders:number;gross:string;paid:string}[];updatedAt:string}>("GET","/v1/reports/summary"+q(filters)),
    compare: (filters:Record<string,string>) => call<{week:{current:CompareWindow;previous:CompareWindow};month:{current:CompareWindow;previous:CompareWindow};generatedAt:string}>("GET","/v1/reports/compare"+q(filters)),
    rankings: (filters:Record<string,string>) => call<{more:boolean;rows:{id:string|null;name:string|null;orders:number;gross:string;afterPay:number;prepaid:number;paid:number;frustrated:number;ticketCents:number}[]}>("GET","/v1/rankings"+q(filters)),
    order: (id: string) => call<OrderDetail>("GET", `/v1/orders/${id}`),
    createOrder: (b: { logisticsType?: "transportadora" | "correios"; deliveryDays?: number; planId: string; affiliateId?: string; totalCents?: number; afterPay?: boolean; scheduledFor?:string; externalId?:string; customer: { name: string; cpf?: string; phone?: string; email?: string; address?: Record<string, string> } }, key?:string) =>
      call<{ id: string; created: boolean }>("POST", "/v1/orders", b,key),
    releaseOrder: (id: string) => call<unknown>("POST", `/v1/orders/${id}/release`),
    transition: (id: string, axis: "platform" | "payment", from: string, to: string) => call<{ ok: boolean }>("POST", `/v1/orders/${id}/transition`, { axis, from, to }),
    returnOrder: (id: string, disposition: "returned" | "discarded", reason?: string) => call<unknown>("POST", `/v1/orders/${id}/return`, { disposition, reason }),
    revealCpf: (id: string) => call<{ cpf: string }>("POST", `/v1/orders/${id}/reveal-cpf`),
    setTracking: (id: string, code: string) => call<{ ok: boolean }>("POST", `/v1/orders/${id}/tracking`, { code }),
    resendTracking: (id: string) => call<{ ok: boolean }>("POST", `/v1/orders/${id}/tracking/resend`),
    applyDce: (id: string, ncm: string) => call<{ accessKey: string; recordedAt: string }>("POST", `/v1/orders/${id}/dce`, { ncm }),
    createShipment: (id: string, b: unknown) => call<{ trackingCode: string; labelUrl: string }>("POST", `/v1/orders/${id}/shipment`, b),
    runOverdue: () => call<unknown>("POST", "/v1/overdue/run"),

    // Catálogo e estoque
    products: () => call<{ products: Product[]; plans: Plan[] }>("GET", "/v1/products"),
    editProduct:(id:string,input:{name:string;description:string;private:boolean},previous:Product)=>call<void>("PATCH","/v1/products/"+id,{...input,previous:{name:previous.name,description:previous.description??"",private:previous.private}}),
    createProduct: (name: string, sku?: string,description?:string,privateProduct?:boolean) => call<{ id: string }>("POST", "/v1/products", { name, sku,description,private:privateProduct }),
    createPlan: (productId: string, b: { name: string; priceCents: number; commissionRule: unknown; bom: { stockItemId: string; qty: number }[] }) => call<{ id: string }>("POST", `/v1/products/${productId}/plans`, b),
    stockItems: () => call<{ items: StockItem[] }>("GET", "/v1/stock-items"),
    createStockItem: (b: { sku: string; name: string; quantity: number; minQuantity: number }) => call<{ id: string }>("POST", "/v1/stock-items", b),
    adjustStock: (id: string, delta: number, reason: "adjust" | "purchase" | "loss") => call<{ quantity: number }>("POST", `/v1/stock-items/${id}/adjust`, { delta, reason }),
    stockMovements: (id: string) => call<{ movements: StockMovement[] }>("GET", `/v1/stock-items/${id}/movements`),

    // Afiliados e comissões
    affiliates: () => call<{ affiliates: { id: string; name: string; active: boolean }[] }>("GET", "/v1/affiliates"),
    createAffiliate: (name: string) => call<{ id: string }>("POST", "/v1/affiliates", { name }),
    affiliateLink: (id: string, planId?: string) => call<{ token: string }>("GET", `/v1/affiliates/${id}/link${q({ planId })}`),
    commissions: () => call<{ affiliates: { affiliateId: string; name: string; accruedCents: number; reversedCents: number; balanceCents: number }[] }>("GET", "/v1/commissions"),

    // Vendas externas
    connectors: () => call<{ approvedProviders?:string[]; connectors: { id: string; provider: string; active: boolean; createdAt: string }[] }>("GET", "/v1/connectors"),
    createConnector: (provider: string) => call<{ id: string; provider: string; path: string; secret: string }>("POST", "/v1/connectors", { provider }),
    createProductLink: (provider: string, externalProductId: string, planId: string) => call<{ id: string }>("POST", "/v1/product-links", { provider, externalProductId, planId }),
    createAffiliateEmailLink: (provider: string, email: string, affiliateId: string) => call<{ id: string }>("POST", "/v1/affiliate-email-links", { provider, email, affiliateId }),
    salesEvents: (status?: string) => call<{ events: SalesEvent[] }>("GET", `/v1/sales-events${q({ status })}`),
    reprocessSales: () => call<{ reprocessed: number; outcomes: Record<string, number> }>("POST", "/v1/sales-events/reprocess"),

    // Transportadora
    carriers: () => call<{ carriers: { id: string; carrierKey: string; enabled: boolean; isDefault: boolean }[] }>("GET", "/v1/carriers"),
    createCarrier: (b: unknown) => call<{ id: string; env: string }>("POST", "/v1/carriers", b),

    // Webhooks de saída
    webhooks: () => call<{ webhooks: { id: string; name: string; url: string; events: string[]; active: boolean }[] }>("GET", "/v1/webhooks"),
    createWebhook: (name: string, url: string, events: string[]) => call<{ id: string; secret: string }>("POST", "/v1/webhooks", { name, url, events }),
    updateWebhook: (id: string, b: { active?: boolean; url?: string; events?: string[]; name?: string }) => call<{ ok: boolean }>("PATCH", `/v1/webhooks/${id}`, b),
    rotateWebhookSecret: (id: string) => call<{ secret: string }>("POST", `/v1/webhooks/${id}/rotate-secret`),
    deliveries: (status?: string) => call<{ deliveries: Delivery[] }>("GET", `/v1/webhooks/deliveries${q({ status })}`),
    resendDelivery: (id: string) => call<{ ok: boolean }>("POST", `/v1/webhooks/deliveries/${id}/resend`),

    // Equipe
    members: (projectId2: string) => call<{ members: Member[] }>("GET", `/v1/projects/${projectId2}/members`),
    requestMembership: (organizationId: string, projectId2: string, role: "operator" | "affiliate") => call<{ id: string }>("POST", "/v1/memberships", { organizationId, projectId: projectId2, role }),
    setIdentity:(id:string,name:string,color:string)=>call<void>("PUT","/v1/projects/"+id+"/identity",{name,color}),
    setOrdersView:(id:string,view:"board"|"table")=>call<void>("PUT","/v1/projects/"+id+"/orders-view",{view}),
    notices:(term:string,before?:string)=>call<{notices:ProjectNotice[];next:string|null}>("GET","/v1/notices"+q({q:term,before})),
    urgentNotices:()=>call<{count:number}>("GET","/v1/notices/urgent"),
    publishNotice:(input:{title:string;category:string;body:string;urgent:boolean})=>call("POST","/v1/notices",input),
    acknowledgeNotice:(id:string)=>call("POST","/v1/notices/"+id+"/acknowledge"),
    profiles:()=>call<{profiles:PermissionProfile[]}>("GET","/v1/permission-profiles"),
    saveProfile:(name:string,capabilities:string[],profile?:PermissionProfile)=>call<{id:string;version:number}>(profile?"PATCH":"POST","/v1/permission-profiles"+(profile?"/"+profile.id:""),{name,capabilities,expectedVersion:profile?.version}),
    applyProfile:(id:string,p:PermissionProfile)=>call("POST","/v1/memberships/"+id+"/profile",{profileId:p.id,version:p.version}),
    approveMembership: (id: string, preset: string) => call<void>("POST", `/v1/memberships/${id}/approve`, { preset }),
    rejectMembership: (id: string) => call<void>("POST", `/v1/memberships/${id}/reject`, {}),
    addTeamMember: (b: { email: string; name: string; password?: string; role: "org_admin" | "project_admin" | "operator" | "affiliate"; preset?: string; profileId?: string; profileVersion?: number }) =>
      call<{ membershipId: string; userId: string; createdUser: boolean }>("POST", "/v1/team", b),

    // Importação
    importCsv: (csv: string, source = "csv") => call<{ id: string; stats: ImportStats }>("POST", "/v1/imports", { csv, source }),

    // Back-office (admin da plataforma)
    backofficeOverview: () => call<{ organizations: BackofficeOrg[] }>("GET", "/v1/backoffice/overview"),
    createSubscription: (orgId: string, b: { planKey: string; monthlyFeeCents: number; orderCap: number }) => call<{ id: string }>("POST", `/v1/backoffice/organizations/${orgId}/subscription`, b),
    setBackofficeStatus: (orgId: string, to: string, reason?: string) => call<{ ok: boolean }>("POST", `/v1/backoffice/organizations/${orgId}/status`, { to, reason }),
    discardPii: (orgId: string, confirm: string) => call<{ customers: number; rawEvents: number }>("POST", `/v1/backoffice/organizations/${orgId}/discard-pii`, { confirm }),
    backofficeAudit: (organizationId?: string) => call<{ entries: { id: number; organizationId: string | null; action: string; meta: Record<string, unknown>; at: string }[] }>("GET", `/v1/backoffice/audit${q({ organizationId })}`),
  };
}
export type ApiClient = ReturnType<typeof createApiClient>;

export interface ShipmentWeight { weightGrams: number; lengthCm: number; widthCm: number; heightCm: number; receivedAt: string }
export interface TagSummary { tag: string; orders: number; cents: number; paid: number; lastUsedAt: string }
export type Logistics = "transportadora" | "correios";
export interface KanbanCounts { total: number; totalCents?: number; stamp?: string; buckets: { key: string; label: string; count: number; cents?: number }[] }
export interface OrderRow {logisticsType?:Logistics;scheduledFor?:string|null;dispatchDate?:string;etaDate?:string;deliveryDays?:number;deliveredAt?:string|null;sellerName?:string|null;sellerAvatar?:string|null;sellerIsAffiliate?:boolean;tags:string[];authorName?:string;paidAt?:string;trackingCode?:string;qtyReturned?:number;qtyDiscarded?:number;returnedAt?:string;returnId?:string; productName?:string; planName?:string; trackingSynced?:boolean; trackingSyncedAt?:string; id: string; externalId: string | null; totalCents: number; customerName: string | null; customerPhone: string | null; createdAt: string; platform: string; shipping: string; payment: string; releasedAt: string | null; buckets: string[] }
export interface OrderDetail {logisticsType?:Logistics;deliveryDays?:number;dispatchDate?:string;address?: { zip?: string; uf?: string; city?: string; district?: string; street?: string; number?: string; complement?: string; deliveryMode?: "delivery" | "pickup" } | null;weights?: ShipmentWeight[];trackingCode?: string | null;tags:string[]; ownAfterDelivery?:boolean;scheduledFor?:string;returnInfo?:{createdAt:string;restored:number;discarded:number;reason:string|null;actorId:string|null;actorName:string|null}; id: string; externalId: string | null; totalCents: number; afterPay: boolean; releasedAt: string | null; customerName: string | null; phone: string | null; email: string | null; cpf: string | null; platform: string; shipping: string; payment: string; paidAt: string | null; deliveredAt: string | null; events: { axis: string; from: string | null; to: string; at: string }[] }
export interface Product {description?:string; id: string; name: string; sku: string | null; private: boolean; active: boolean }
export interface Plan { id: string; productId: string; name: string; priceCents: number; commissionRule: { type?: string; bps?: number; cents?: number }; bom: { stockItemId: string; qty: number }[]; active: boolean }
export interface StockItem { id: string; sku: string; name: string; quantity: number; minQuantity: number }
export interface StockMovement {actorName?:string;actorId?:string;productName?:string; id: number; delta: number; reason: string; orderId: string | null; createdAt: string }
export interface SalesEvent { id: string; provider: string; eventId: string; status: string; attempts: number; receivedAt: string }
export interface Delivery { id: string; webhookId: string; event: string; status: string; attempts: number; lastStatusCode: number | null; lastError: string | null; nextAttemptAt: string | null; createdAt: string }
export interface Member { id: string; userId: string; email: string; name: string; role: string; capabilities: string[]; projectId: string | null; approved: boolean }
export interface ImportStats { total: number; created: number; duplicates: number; failed: number; errors: { row: number; error: string }[] }
export interface BackofficeOrg { organizationId: string; name: string; status: string; plan: string | null; monthlyFeeCents: number | null; orderCap: number; usedThisMonth: number; projects: number; goLiveAt: string | null; suspendedAt: string | null }

export interface PermissionProfile {id:string;name:string;version:number;capabilities:string[]}

export interface ProjectNotice {id:string;title:string;body:string;category:string;author:string;urgent:boolean;acknowledged:boolean;publishedAt:string}
