import { useEffect, useState } from 'react'
import { api } from '../api.js'
import { formatarNumeroBr } from '../numero.js'
import { formatarDuracao } from '../producaoCampos.js'

const hora = (iso) => (iso ? iso.slice(11, 16) : '—')
const dia = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : '—')
const plural = (n, a, b) => (n === 1 ? a : b)

/**
 * Pausas dos apontamentos no periodo do Relatorio: quanto tempo se perdeu e por qual motivo
 * (Falta de material, refeicao, manutencao...). O historico e guardado pelo servidor no
 * Finalizar (server/paradas.js); as pausas do app nao existem no Nomus.
 */
export default function PainelPausas({ inicio, fim }) {
  const [dados, setDados] = useState(null)
  const [erro, setErro] = useState(null)
  const [verTodas, setVerTodas] = useState(false)

  useEffect(() => {
    let cancelado = false
    setDados(null)
    api
      .paradas(inicio, fim)
      .then((d) => !cancelado && (setDados(d), setErro(null)))
      .catch((e) => !cancelado && setErro(e.message))
    return () => {
      cancelado = true
    }
  }, [inicio, fim])

  if (erro) return <p className="aviso aviso--erro">{erro}</p>
  if (!dados) return null

  const { lista, resumo } = dados
  const visiveis = verTodas ? lista : lista.slice(0, 10)

  return (
    <section className="pausas" aria-label="Pausas do período">
      <h2 className="lista-titulo">Pausas do período</h2>

      {lista.length === 0 ? (
        <p className="vazio pausas__vazio">Nenhuma pausa registrada neste período.</p>
      ) : (
        <>
          <div className="pausas__grade">
            <div className="indicador pausas__total">
              <span className="indicador__titulo">Tempo parado</span>
              <span className="indicador__valor">{formatarDuracao(resumo.total.tempoMs)}</span>
              <span className="indicador__aux">
                {resumo.total.pausas} {plural(resumo.total.pausas, 'pausa', 'pausas')}
              </span>
            </div>
            {resumo.porMotivo.map((m) => (
              <div className="indicador" key={m.motivo}>
                <span className="indicador__titulo">{m.motivo}</span>
                <span className="indicador__valor">{formatarDuracao(m.tempoMs)}</span>
                <span className="indicador__aux">
                  {m.pausas} {plural(m.pausas, 'pausa', 'pausas')} · {formatarNumeroBr((m.tempoMs / resumo.total.tempoMs) * 100)}% do tempo parado
                  {m.local ? ' · só no app' : ''}
                </span>
              </div>
            ))}
          </div>

          <div className="tabela-wrap">
            <table className="relatorio-producao__tabela">
              <thead>
                <tr>
                  <th>Data</th>
                  <th>Início</th>
                  <th>Fim</th>
                  <th className="col-numerica">Duração</th>
                  <th>Motivo</th>
                  <th>OS</th>
                  <th>Etapa</th>
                  <th>Colaborador</th>
                </tr>
              </thead>
              <tbody>
                {visiveis.map((p) => (
                  <tr key={p.id}>
                    <td>{dia(p.data)}</td>
                    <td>{hora(p.inicio)}</td>
                    <td>{hora(p.fim)}</td>
                    <td className="col-numerica">{formatarDuracao(p.duracaoMs)}</td>
                    <td>{p.motivo}</td>
                    <td>{p.nomeOrdem ?? '—'}</td>
                    <td>{p.etapa ?? '—'}</td>
                    <td>{p.funcionario?.nome ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {lista.length > 10 && (
            <button type="button" className="botao botao--neutro pausas__mais" onClick={() => setVerTodas((v) => !v)}>
              {verTodas ? 'Mostrar só as 10 mais recentes' : `Ver todas as ${lista.length} pausas`}
            </button>
          )}
        </>
      )}
    </section>
  )
}
