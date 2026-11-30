/** Helpers das telas de RNC (regras no servidor, ver server/rnc.js). */

/** Copia do objeto com o valor em `caminho` trocado: definir(r, ['decisao', 'tipo'], 'ACAO'). */
export function definir(objeto, caminho, valor) {
  const [chave, ...resto] = caminho
  const copia = Array.isArray(objeto) ? [...objeto] : { ...(objeto ?? {}) }
  copia[chave] = resto.length ? definir(copia[chave], resto, valor) : valor
  return copia
}

/** Filtro da lista: status ('abertas' = tudo que nao foi encerrado/cancelado), setor e busca livre. */
export function filtrarRncs(lista, { status = 'abertas', setor = '', busca = '' } = {}) {
  const termo = busca.trim().toLowerCase()
  return lista.filter((r) => {
    if (status === 'abertas' && (r.status === 'ENCERRADA' || r.status === 'CANCELADA')) return false
    if (status === 'atrasadas' && !r.atrasada) return false
    if (!['abertas', 'atrasadas', 'todas'].includes(status) && r.status !== status) return false
    if (setor && r.setorOrigem !== setor) return false
    if (!termo) return true
    return [r.numero, r.produto, r.referencia, r.clienteFornecedor, r.tipoProblema, r.emitente?.nome]
      .filter(Boolean)
      .some((t) => t.toLowerCase().includes(termo))
  })
}

export const dataHoraCurta = (iso) =>
  iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—'

/** Medidas finais de uma foto reduzida pra caber em `maximo` pixels no maior lado. */
export function medidasReduzidas(largura, altura, maximo = 1600) {
  const fator = Math.min(1, maximo / Math.max(largura, altura))
  return { largura: Math.round(largura * fator), altura: Math.round(altura * fator) }
}

/** Reduz a foto da camera (varios MB) pra um JPEG leve antes de enviar. So no navegador. */
export async function reduzirFoto(arquivo) {
  const imagem = await createImageBitmap(arquivo, { imageOrientation: 'from-image' })
  const { largura, altura } = medidasReduzidas(imagem.width, imagem.height)
  const tela = document.createElement('canvas')
  tela.width = largura
  tela.height = altura
  tela.getContext('2d').drawImage(imagem, 0, 0, largura, altura)
  return new Promise((resolve, reject) =>
    tela.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Não foi possível ler a foto.'))), 'image/jpeg', 0.82),
  )
}
