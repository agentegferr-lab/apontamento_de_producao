import { useEffect, useState } from 'react'
import { api } from '../api.js'
import { formatarNumeroBr } from '../numero.js'
import { dataHoraCurta, filtrarRncs } from '../rncCampos.js'

export function Selo({ r }) {
  const tom = r.status === 'ENCERRADA' ? 'ok' : r.status === 'CANCELADA' ? 'off' : r.atrasada ? 'erro' : 'aberta'
  return <span className={`rnc__selo rnc__selo--${tom}`}>{r.statusRotulo}</span>
}

/** Controle da Qualidade: numero, data, origem, setor, gravidade, status e prazo de cada RNC. */
export default function TelaRncLista({ opcoes, onAbrir, onVoltar }) {
  const [lista, setLista] = useState(null)
  const [erro, setErro] = useState(null)
  const [filtro, setFiltro] = useState({ status: 'abertas', setor: '', busca: '' })

  useEffect(() => {
    api.rnc.listar().then(setLista).catch((e) => setErro(e.message))
  }, [])

  const mudar = (campo) => (e) => setFiltro((atual) => ({ ...atual, [campo]: e.target.value }))
  const visiveis = filtrarRncs(lista ?? [], filtro)
  const abertas = filtrarRncs(lista ?? [], { status: 'abertas' })
  const rotulo = (grupo, id) => opcoes?.[grupo]?.find((o) => o.id === id)?.rotulo ?? '—'

  return (
    <main className="entregas rnc-lista">
      <div className="entregas__topo">
        <div>
          <h1 className="entregas__titulo">NÃO CONFORMIDADES</h1>
          <p className="entregas__subtitulo">Acompanhamento e tratativa das RNCs (FQ-001).</p>
        </div>
        <div className="entregas__acoes-topo">
          <button type="button" className="botao botao--neutro eps__botao-topo" onClick={onVoltar}>
            ← Voltar para abertura
          </button>
        </div>
      </div>

      <div className="entregas__indicadores">
        {[
          ['Em aberto', abertas.length],
          ['Atrasadas', abertas.filter((r) => r.atrasada).length],
          ['Gravidade alta em aberto', abertas.filter((r) => r.gravidade === 'ALTA').length],
          ['Encerradas', (lista ?? []).filter((r) => r.status === 'ENCERRADA').length],
        ].map(([titulo, valor]) => (
          <div className="indicador" key={titulo}>
            <span className="indicador__titulo">{titulo}</span>
            <span className="indicador__valor">{valor}</span>
          </div>
        ))}
      </div>

      <div className="eps__periodos eps__periodos--topo">
        <select className="seletor" value={filtro.status} onChange={mudar('status')} aria-label="Status">
          <option value="abertas">Em aberto</option>
          <option value="atrasadas">Atrasadas</option>
          <option value="todas">Todas</option>
          {Object.entries(opcoes?.status ?? {}).map(([id, nome]) => (
            <option key={id} value={id}>
              {nome}
            </option>
          ))}
        </select>
        <select className="seletor" value={filtro.setor} onChange={mudar('setor')} aria-label="Setor de origem">
          <option value="">Todos os setores de origem</option>
          {(opcoes?.setoresOrigem ?? []).map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <input className="modal__campo rnc__busca" value={filtro.busca} onChange={mudar('busca')} placeholder="Buscar número, produto, cliente..." aria-label="Buscar" />
      </div>

      {erro && <p className="aviso aviso--erro">{erro}</p>}
      {!lista && !erro && <p className="vazio">Carregando...</p>}
      {lista && visiveis.length === 0 && <p className="vazio">Nenhuma RNC com esse filtro.</p>}

      {visiveis.length > 0 && (
        <div className="tabela-wrap">
          <table className="relatorio-producao__tabela">
            <thead>
              <tr>
                <th>Nº</th>
                <th>Abertura</th>
                <th>Problema</th>
                <th>Origem</th>
                <th>Setor de origem</th>
                <th className="col-numerica">Qtd.</th>
                <th>Gravidade</th>
                <th>Status</th>
                <th>Prazo</th>
              </tr>
            </thead>
            <tbody>
              {visiveis.map((r) => (
                <tr key={r.id} className="rnc__linha" onClick={() => onAbrir(r.id)}>
                  <td>
                    <button type="button" className="rnc__numero" onClick={() => onAbrir(r.id)}>
                      {r.numero}
                    </button>
                  </td>
                  <td>{dataHoraCurta(r.abertaEm)}</td>
                  <td>
                    {r.tipoProblema}
                    {r.produto && <small className="rnc__sub">{r.produto}</small>}
                  </td>
                  <td>{rotulo('origens', r.origem)}</td>
                  <td>{r.setorOrigem}</td>
                  <td className="col-numerica">
                    {formatarNumeroBr(r.quantidade ?? 0)} {r.unidade}
                  </td>
                  <td>{r.gravidade ? rotulo('gravidades', r.gravidade) : '—'}</td>
                  <td>
                    <Selo r={r} />
                  </td>
                  <td className={r.atrasada ? 'eps__neg' : ''}>{r.prazo ? dataHoraCurta(r.prazo) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  )
}
