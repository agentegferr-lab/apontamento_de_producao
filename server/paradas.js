import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { AppError } from './erros.js'

/**
 * Historico das PAUSAS dos apontamentos: motivo, inicio, fim e duracao de cada uma, guardado
 * quando o processo e finalizado. As pausas por motivo do Nomus tambem viram apontamento la;
 * as do app (Falta de material, Pausa para refeicao — ver paradasLocais.js) nao, e sao a razao
 * deste arquivo: sem ele o tempo perdido nessas pausas sumiria no Finalizar.
 * Mesmo padrao de armazenamento dos outros modulos (JSON local em dados/, fora do Git).
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ARQUIVO = process.env.ARQUIVO_PARADAS ? path.resolve(process.env.ARQUIVO_PARADAS) : path.join(__dirname, '..', 'dados', 'paradas.json')
const REGEX_DATA = /^\d{4}-\d{2}-\d{2}$/

let itens = []

function carregar() {
  try {
    const dados = JSON.parse(fs.readFileSync(ARQUIVO, 'utf8'))
    itens = Array.isArray(dados) ? dados : []
    console.log(`[paradas] ${itens.length} pausa(s) no historico`)
  } catch (erro) {
    if (erro.code !== 'ENOENT') {
      fs.copyFileSync(ARQUIVO, `${ARQUIVO}.ilegivel-${Date.now()}`) // nao sobrescreve a evidencia
      console.error(`[paradas] ARQUIVO ILEGIVEL (${ARQUIVO}) — copia guardada, subindo vazio:`, erro.message)
    }
    itens = []
  }
}

function gravar() {
  fs.mkdirSync(path.dirname(ARQUIVO), { recursive: true })
  fs.writeFileSync(`${ARQUIVO}.tmp`, JSON.stringify(itens, null, 2), 'utf8')
  fs.renameSync(`${ARQUIVO}.tmp`, ARQUIVO)
}

carregar()

/** Duracao entre dois instantes locais "YYYY-MM-DDTHH:mm:ss" (ms; 0 se invalido). */
export function duracaoEntre(inicio, fim) {
  const ms = new Date(fim).getTime() - new Date(inicio).getTime()
  return Number.isFinite(ms) && ms > 0 ? ms : 0
}

/** Pausas de um registro em andamento ja finalizado (so as com duracao). */
export function pausasDoRegistro(registro) {
  return (registro.segmentos ?? [])
    .map((seg, i) => ({ seg, i }))
    .filter(({ seg }) => seg.tipo === 'PARADA' && duracaoEntre(seg.inicio, seg.fim) > 0)
    .map(({ seg, i }) => ({
      id: `${registro.id}:${i}`, // estavel: um Finalizar repetido nao duplica
      inicio: seg.inicio,
      fim: seg.fim,
      data: String(seg.fim).slice(0, 10),
      duracaoMs: duracaoEntre(seg.inicio, seg.fim),
      motivo: seg.nomeAtividade ?? 'Sem motivo',
      local: seg.local === true,
      idOrdem: registro.idOrdem ?? null,
      nomeOrdem: registro.nomeOrdem ?? null,
      operacao: registro.operacao ?? null,
      etapa: registro.descricao ?? null,
      recurso: registro.nomeRecurso ?? null,
      funcionario: { id: registro.idFuncionario ?? null, nome: registro.nomeFuncionario ?? null },
    }))
}

/** Total, por motivo, por recurso (setor) e por colaborador — mais tempo parado primeiro. */
export function resumirParadas(lista) {
  const total = { pausas: 0, tempoMs: 0 }
  const grupos = { porMotivo: new Map(), porRecurso: new Map(), porColaborador: new Map() }
  const somar = (mapa, chave, base, pausa) => {
    if (!mapa.has(chave)) mapa.set(chave, { ...base, pausas: 0, tempoMs: 0 })
    const g = mapa.get(chave)
    g.pausas += 1
    g.tempoMs += pausa.duracaoMs
  }
  for (const p of lista) {
    total.pausas += 1
    total.tempoMs += p.duracaoMs
    somar(grupos.porMotivo, p.motivo, { motivo: p.motivo, local: p.local }, p)
    somar(grupos.porRecurso, p.recurso ?? '—', { recurso: p.recurso ?? '—' }, p)
    somar(grupos.porColaborador, p.funcionario?.nome ?? '—', { nome: p.funcionario?.nome ?? '—' }, p)
  }
  const ordenar = (mapa) => [...mapa.values()].sort((a, b) => b.tempoMs - a.tempoMs)
  return { total, porMotivo: ordenar(grupos.porMotivo), porRecurso: ordenar(grupos.porRecurso), porColaborador: ordenar(grupos.porColaborador) }
}

export const paradas = {
  /** Guarda as pausas de um processo finalizado. Repetir o mesmo registro nao duplica. */
  registrar(registro) {
    const novas = pausasDoRegistro(registro).filter((p) => !itens.some((i) => i.id === p.id))
    if (novas.length === 0) return 0
    itens.push(...novas.map((p) => ({ ...p, registradoEm: new Date().toISOString() })))
    gravar()
    return novas.length
  },

  /** Pausas que TERMINARAM em [inicio, fim] (AAAA-MM-DD, inclusivos), mais recentes primeiro. */
  listar({ inicio, fim } = {}) {
    if (!REGEX_DATA.test(inicio ?? '') || !REGEX_DATA.test(fim ?? '')) throw new AppError('inicio e fim devem estar no formato AAAA-MM-DD.', 400)
    return itens.filter((p) => p.data >= inicio && p.data <= fim).sort((a, b) => b.fim.localeCompare(a.fim))
  },
}
