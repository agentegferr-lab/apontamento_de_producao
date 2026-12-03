import { desenharCode128 } from './codigoBarras.js'

/**
 * Etiquetas do almoxarifado em A4 (3 colunas x 8 linhas, 70 x 37 mm, formato comum das folhas
 * de etiqueta adesiva). Cada uma: nome do item, codigo de barras do codigo do app e prateleira.
 */
const MM = 72 / 25.4
const COLUNAS = 3
const LINHAS = 8
const LARGURA = 70 * MM
const ALTURA = 37 * MM

export function gerarPdfEtiquetas(doc, itens) {
  const margemX = (doc.page.width - COLUNAS * LARGURA) / 2
  const margemY = (doc.page.height - LINHAS * ALTURA) / 2
  itens.forEach((item, i) => {
    const naPagina = i % (COLUNAS * LINHAS)
    if (i > 0 && naPagina === 0) doc.addPage()
    const x = margemX + (naPagina % COLUNAS) * LARGURA
    const y = margemY + Math.floor(naPagina / COLUNAS) * ALTURA
    const pad = 4 * MM
    const util = LARGURA - pad * 2

    doc.lineWidth(0.3).strokeColor('#cccccc').rect(x, y, LARGURA, ALTURA).stroke() // guia de corte
    doc.fillColor('#000').font('Helvetica-Bold').fontSize(8.5)
    doc.text(item.nome, x + pad, y + pad - 2, { width: util, height: 21, ellipsis: true })
    desenharCode128(doc, item.codigo, x + pad, y + 13 * MM, util, 12 * MM)
    doc.font('Helvetica-Bold').fontSize(9).text(item.codigo, x + pad, y + 26.5 * MM, { width: util / 2, lineBreak: false })
    doc.font('Helvetica').fontSize(8).text(item.prateleira ? `Prateleira ${item.prateleira}` : item.categoria, x + pad + util / 2, y + 26.7 * MM, { width: util / 2, align: 'right', lineBreak: false })
    doc.fontSize(7).fillColor('#555').text(item.unidade, x + pad, y + 31 * MM, { width: util, lineBreak: false })
  })
}
