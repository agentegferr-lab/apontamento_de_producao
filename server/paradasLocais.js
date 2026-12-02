/**
 * Motivos de pausa que existem so no app, nao no Nomus (Falta de material, Pausa para refeicao).
 *
 * O tempo parado ja nao conta como producao; com motivo do Nomus a parada vira apontamento no
 * ERP. Estes nao tem atividade la, entao o intervalo de pausa fica so no terminal (o tempo
 * produzido antes e depois continua indo normalmente ao Nomus no Finalizar).
 */

export const MOTIVOS_LOCAIS = [
  { id: 'LOCAL-REFEICAO', nome: 'Pausa para refeição' },
  { id: 'LOCAL-FALTA-MATERIAL', nome: 'Falta de material' },
]

const semAcento = (t) =>
  String(t ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim()
    .toLowerCase()

export function motivoLocalPorId(id) {
  const motivo = MOTIVOS_LOCAIS.find((m) => m.id === String(id))
  return motivo ? { ...motivo, local: true } : null
}

/**
 * Motivos do Nomus + os locais, no formato da tela. Um motivo local nao entra se o Nomus ja tem
 * uma atividade com o mesmo nome (a do Nomus vale: ela grava a parada no ERP).
 */
export function motivosDaTela(motivosNomus) {
  const nomes = new Set(motivosNomus.map((m) => semAcento(m.nome)))
  const locais = MOTIVOS_LOCAIS.filter((m) => !nomes.has(semAcento(m.nome))).map((m) => ({
    id: m.id,
    nome: m.nome,
    aptQtdProduzida: false,
    aptPercentualProdAndamento: false,
    tratamentoQtde: null,
    local: true,
  }))
  return [...motivosNomus, ...locais]
}

/**
 * Segmentos que vao pro Nomus no Finalizar, com o indice ORIGINAL (o retry marca por ele).
 * Pausa local nunca vai; intervalo de duracao zero tambem nao (o Nomus pode recusar), a menos
 * que TODOS sejam zero — sem apontamento a etapa nunca conclui, entao manda o primeiro.
 */
export function segmentosParaNomus(segmentos) {
  const comIndice = segmentos.map((seg, i) => ({ seg, i })).filter(({ seg }) => !seg.local)
  const uteis = comIndice.filter(({ seg }) => seg.fim > seg.inicio)
  return uteis.length > 0 ? uteis : comIndice.slice(0, 1)
}
