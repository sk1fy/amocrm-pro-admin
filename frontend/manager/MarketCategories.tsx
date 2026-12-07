import { Pagination } from '../src/components/Pagination'
import { useArrayPagination } from '../src/components/useArrayPagination'
import { useId, useRef, useState, type ReactNode } from 'react'
import type { MarketCategory, MarketCategoryChange } from './marketApi'
import styles from './MarketCategories.module.css'

type Props = {
  categories?: MarketCategory[]
  editable: boolean
  locked: boolean
  onChange: (change: MarketCategoryChange, onSaved?: () => void) => void
  onFilter: (category: string) => void
  onOpenChange: (open: boolean) => void
  feedback: ReactNode
}

export function MarketCategories({
  categories,
  editable,
  locked,
  onChange,
  onFilter,
  onOpenChange,
  feedback,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  const newCategory = useId()
  const [name, setName] = useState('')
  const entries = categories
    ?.slice()
    .sort((a, b) => b.widgetCount - a.widgetCount || a.name.localeCompare(b.name, 'ru'))
  const categoryPage = useArrayPagination(entries ?? [], 'market_categories')

  return (
    <>
      <button
        type="button"
        disabled={!entries}
        onClick={() => {
          dialog.current?.showModal()
          onOpenChange(true)
        }}
      >
        Справочник{entries ? ' · ' + entries.length : ''}
      </button>
      <dialog
        ref={dialog}
        className={styles.dialog}
        aria-labelledby={title}
        onClose={() => onOpenChange(false)}
      >
        <header className={styles.header}>
          <div>
            <h2 id={title}>Категории amoМаркета</h2>
            <p>
              Категории доступны в фильтре и в строках виджетов.
              {editable ? ' Введите название другой категории, чтобы объединить их.' : ''}
            </p>
          </div>
          <button
            type="button"
            aria-label="Закрыть справочник"
            onClick={() => dialog.current?.close()}
          >
            ×
          </button>
        </header>
        <div className={styles.body}>
          {entries?.length ? (
            <div className={styles.list}>
              <table>
                <thead>
                  <tr>
                    <th scope="col">Категория</th>
                    <th scope="col" colSpan={2}>
                      Виджетов
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {categoryPage.rows.map(({ code, name: currentName, widgetCount }) => (
                    <tr key={code}>
                      <td>
                        {editable ? (
                          <input
                            key={currentName}
                            aria-label={'Переименовать ' + currentName}
                            defaultValue={currentName}
                            maxLength={100}
                            readOnly={locked}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter') event.currentTarget.blur()
                              if (event.key === 'Escape') {
                                event.preventDefault()
                                event.currentTarget.value = currentName
                                event.currentTarget.blur()
                              }
                            }}
                            onBlur={(event) => {
                              const value = event.currentTarget.value.trim()
                              event.currentTarget.value = currentName
                              if (!locked && value && value !== currentName) {
                                onChange({ action: 'rename', code, name: value })
                              }
                            }}
                          />
                        ) : (
                          currentName
                        )}
                      </td>
                      <td className={styles.count}>
                        {widgetCount ? (
                          <button
                            type="button"
                            aria-label={
                              'Показать виджеты категории «' + currentName + '» · ' + widgetCount
                            }
                            onClick={() => {
                              onFilter(code)
                              dialog.current?.close()
                            }}
                          >
                            {widgetCount}
                          </button>
                        ) : (
                          '0'
                        )}
                      </td>
                      <td className={styles.delete}>
                        {editable && widgetCount === 0 ? (
                          <button
                            type="button"
                            aria-label={'Удалить категорию «' + currentName + '»'}
                            disabled={locked}
                            onClick={() => onChange({ action: 'delete', code })}
                          >
                            ×
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {categoryPage.pagination ? (
                <Pagination {...categoryPage.pagination} label="Страницы списка категорий" />
              ) : null}
            </div>
          ) : (
            <p role="status">
              {entries ? 'В справочнике пока нет категорий.' : 'Загружаем категории…'}
            </p>
          )}
          {editable ? (
            <form
              className={styles.add}
              onSubmit={(event) => {
                event.preventDefault()
                if (!locked && name.trim()) {
                  onChange({ action: 'create', name: name.trim() }, () => setName(''))
                }
              }}
            >
              <label htmlFor={newCategory}>Новое значение</label>
              <input
                id={newCategory}
                placeholder="Например, Документы"
                value={name}
                onChange={(event) => setName(event.currentTarget.value)}
                maxLength={100}
                required
              />
              <button type="submit" disabled={locked || !name.trim()}>
                + В справочник
              </button>
            </form>
          ) : null}
          {feedback}
        </div>
        <footer className={styles.footer}>
          {editable ? <span>Изменения сохраняются сразу.</span> : null}
          <button type="button" data-variant="primary" onClick={() => dialog.current?.close()}>
            Готово
          </button>
        </footer>
      </dialog>
    </>
  )
}
