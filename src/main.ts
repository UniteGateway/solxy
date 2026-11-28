import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import { useSceneStore, loadConfig, attachAutosave } from './stores/scene'
import { vNumeric } from './directives/numeric'
import { router } from './router'
import './style.css'
import './solbid/solbid.css'

declare global {
  interface Window {
    __solixSplash?: {
      setProgress: (frac: number, label?: string) => void
      done: () => void
    }
  }
}

const splash = window.__solixSplash

const pinia = createPinia()
const app = createApp(App)
app.use(pinia)
app.use(router)
app.directive('numeric', vNumeric)

const store = useSceneStore()
splash?.setProgress(0.15, 'Loading config')
loadConfig(store).finally(() => {
  splash?.setProgress(0.35, 'Applying theme')
  document.documentElement.setAttribute('data-theme', store.theme)
  attachAutosave(store)
  splash?.setProgress(0.45, 'Mounting UI')
  app.mount('#app')
  // The 3D Viewer dismisses the splash once its scene renders; every other screen (dashboard, projects, site
  // workspace) has no scene, so dismiss it as soon as the first route is ready.
  router.isReady().then(() => {
    const path = router.currentRoute.value.path
    if (!(path === '/designer' || path.endsWith('/design'))) splash?.done()
  })
})
