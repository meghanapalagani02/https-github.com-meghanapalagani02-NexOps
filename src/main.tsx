import { createRoot } from 'react-dom/client'
import '@fontsource-variable/archivo/wdth.css'
import '@fontsource-variable/inter/wght.css'
import 'lenis/dist/lenis.css'
import './index.css'
import App from './App.tsx'

// No <StrictMode> so Umbra's WebGL2 shaders never double-mount their rAF loops in dev.
createRoot(document.getElementById('root') as HTMLElement).render(<App />)
