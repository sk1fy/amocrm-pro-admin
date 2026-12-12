import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/pt-sans/400.css'
import '@fontsource/pt-sans/700.css'
import '../src/app/reset.css'
import '../src/app/theme.css'
import { PartnerApp } from './PartnerApp'

const root = document.getElementById('root')
if (!root) throw new Error('root element is missing')
createRoot(root).render(
  <StrictMode>
    <PartnerApp />
  </StrictMode>,
)
