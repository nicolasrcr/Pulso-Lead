export * from "./types";
export { posPagoV1 } from "./pos-pago.v1";

// Projeções do Pulso. O estado comercial continua independente da entrega.
export const exceptionBuckets = [
  {key:"frustrados",label:"Frustrados",match:["platform:frustrado"]},
  {key:"roubos",label:"Roubos",match:["platform:roubo","shipping:roubado"]},
  {key:"com_reverso",label:"Devolvido com Reverso",match:["shipping:retornado_reverso"]},
  {key:"retornados",label:"Retornado",match:["shipping:devolvido"]},
  {key:"sem_custo",label:"Cancelado Sem Custo",match:["platform:cancelado_sem_custo"]},
];
