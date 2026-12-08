import { apiFetchResponse, queryString } from '../src/api/client'
import { accountPath, isCalendarDate, type AccountId, type AuditPeriod } from './accountsApi'
import { date, isUUID, record } from './installationsApi'

export type SavedPipelineReport = AuditPeriod & {
  observedAt: string
  revision: string
}

export type PipelineCatalogRow = {
  id: string
  name: string
  stages: { id: string; name: string; kind: 'open' | 'won' | 'lost' }[]
}

function invalid(): never {
  throw new Error('invalid pipeline reports response')
}

function catalogName(value: unknown): string {
  return typeof value === 'string' && value.length > 0 ? value : invalid()
}

export async function listSavedPipelineReports(
  account: AccountId,
  cursor: string | undefined,
  signal: AbortSignal,
) {
  const { data } = await apiFetchResponse<unknown>(
    accountPath(account) + '/pipeline-reports' + queryString({ cursor }),
    { signal },
  )
  const page = record(data)
  if (!Array.isArray(page.items) || page.items.length > 25) invalid()
  const items = page.items.map((raw): SavedPipelineReport => {
    const item = record(raw)
    if (
      !isCalendarDate(item.from) ||
      !isCalendarDate(item.to) ||
      item.from > item.to ||
      !isUUID(item.revision)
    )
      invalid()
    return {
      from: item.from,
      to: item.to,
      observedAt: date(item.observed_at),
      revision: item.revision,
    }
  })
  const next = page.next_cursor
  if (next !== undefined && (typeof next !== 'string' || !next || next.length > 200)) invalid()
  return { items, next }
}

export async function getPipelineCatalog(
  account: AccountId,
  signal: AbortSignal,
): Promise<PipelineCatalogRow[]> {
  const { data } = await apiFetchResponse<unknown>(accountPath(account) + '/pipeline-catalog', {
    signal,
  })
  const catalog = record(data)
  if (!Array.isArray(catalog.pipelines) || catalog.pipelines.length > 50) invalid()
  return catalog.pipelines.map((raw) => {
    const pipeline = record(raw)
    if (!Array.isArray(pipeline.stages) || pipeline.stages.length > 100) invalid()
    return {
      id: catalogName(pipeline.id),
      name: catalogName(pipeline.name),
      stages: pipeline.stages.map((rawStage) => {
        const stage = record(rawStage)
        const { kind } = stage
        if (kind !== 'open' && kind !== 'won' && kind !== 'lost') invalid()
        return { id: catalogName(stage.id), name: catalogName(stage.name), kind }
      }),
    }
  })
}

export async function deleteSavedPipelineReport(
  account: AccountId,
  item: SavedPipelineReport,
  key: string,
) {
  const response = await apiFetchResponse(accountPath(account) + '/pipeline-reports/delete', {
    method: 'POST',
    headers: { 'Idempotency-Key': key },
    body: JSON.stringify({
      from: item.from,
      to: item.to,
      observed_at: item.observedAt,
      revision: item.revision,
    }),
  })
  return response.status === 204
}
