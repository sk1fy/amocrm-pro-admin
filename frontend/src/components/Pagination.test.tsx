import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { Pagination } from './Pagination'

function List() {
  const [page, setPage] = useState(3)
  const start = (page - 1) * 25
  const count = Math.min(25, 187 - start)
  return (
    <>
      <ul>
        {Array.from({ length: count }, (_, index) => (
          <li key={index}>Запись {start + index + 1}</li>
        ))}
      </ul>
      <Pagination
        rowCount={count}
        total={187}
        page={page}
        pageCount={8}
        limit={25}
        onPageChange={setPage}
      />
    </>
  )
}

describe('Pagination', () => {
  it('jumps between pages of a list and shows the actual last range', () => {
    render(<List />)
    fireEvent.click(screen.getByRole('button', { name: 'Последняя страница' }))
    expect(screen.getByRole('button', { name: 'Страница 8' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(screen.getByRole('button', { name: 'Последняя страница' })).toBeDisabled()
    expect(screen.getByText('176–187 из 187')).toBeInTheDocument()
    expect(screen.getAllByRole('listitem')).toHaveLength(12)
    fireEvent.click(screen.getByRole('button', { name: 'Первая страница' }))
    expect(screen.getByRole('button', { name: 'Предыдущая страница' })).toBeDisabled()
    expect(screen.getByText('Запись 1')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Страница 2' }))
    expect(screen.getByText('Запись 26')).toBeInTheDocument()
  })
})
