import { createRoot } from 'react-dom/client'
import { App } from './components/App'
import { startSession } from './state/session'
import './style.css'

createRoot(document.getElementById('root')!).render(<App />)
startSession()
