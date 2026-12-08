/** Helpers das telas do Almoxarifado (regras no servidor, ver server/almoxarifado.js). */

const semAcento = (t) =>
  String(t ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()

/** Busca por pedacos de palavras no nome, codigo, codigo do Nomus e prateleira ("paraf 4" acha "PARAFUSO 12 X 4"). */
export function filtrarItens(itens, { busca = '', categoria = '' } = {}) {
  const termos = semAcento(busca).split(/\s+/).filter(Boolean)
  return itens.filter((i) => {
    if (categoria && i.categoria !== categoria) return false
    if (termos.length === 0) return true
    const alvo = semAcento([i.nome, i.codigo, i.codigoNomus, i.prateleira && `prateleira ${i.prateleira}`].filter(Boolean).join(' '))
    return termos.every((t) => alvo.includes(t))
  })
}

/** Item com codigo de etiqueta (BOB-001) ou do Nomus exatamente igual ao lido; null se nao houver. */
export function itemPeloCodigo(itens, codigo) {
  const alvo = String(codigo ?? '').trim().toUpperCase().replace(/\s+/g, '')
  if (!alvo) return null
  const norm = (c) => String(c ?? '').trim().toUpperCase().replace(/\s+/g, '')
  return itens.find((i) => norm(i.codigo) === alvo || (i.codigoNomus && norm(i.codigoNomus) === alvo)) ?? null
}

/** Texto do numero digitado ("1.234,5", "12,5") -> numero, ou NaN. */
export function numeroDigitado(texto) {
  let t = String(texto ?? '').trim()
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.')
  return t === '' ? NaN : Number(t)
}

/** Soma `delta` na quantidade digitada, sem passar de zero pra baixo; devolve texto com virgula. */
export function somarQuantidade(texto, delta) {
  const atual = numeroDigitado(texto)
  const base = Number.isFinite(atual) ? atual : 0
  const novo = Math.max(0, Math.round((base + delta) * 1000) / 1000)
  return novo === 0 ? '' : String(novo).replace('.', ',')
}

export const ROTULO_SITUACAO = {
  ZERADO: 'Zerado',
  BAIXO: 'Baixo',
  OK: 'Ok',
  SEM_USO: 'Sem estoque',
}

export function formatarQtd(n) {
  return Number(n ?? 0).toLocaleString('pt-BR', { maximumFractionDigits: 3 })
}

/** "12 bobina" -> "12 bobinas" so pras unidades por extenso que conhecemos. */
export function comUnidade(n, unidade) {
  const plurais = { bobina: 'bobinas', bloco: 'blocos', placa: 'placas', caixa: 'caixas', tubo: 'tubos', lata: 'latas', 'galão': 'galões', pacote: 'pacotes' }
  const u = Math.abs(Number(n)) === 1 ? unidade : plurais[unidade] ?? unidade
  return `${formatarQtd(n)} ${u}`
}

export const dataHora = (iso) =>
  iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—'

export const diaBr = (chave) => (chave ? chave.split('-').reverse().join('/') : '—')

export const KG_POR_CAIXA_DE_TINTA = 25
/** Tinta controlada em kg (a caixa fechada tem 25 kg). */
export const tintaEmKg = (item) => item?.categoria === 'Tintas' && item?.unidade === 'kg'
