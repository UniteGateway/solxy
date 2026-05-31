import { ref, onMounted, onBeforeUnmount, readonly } from 'vue'

const MOBILE_MAX = 767

export function useBreakpoint() {
  const isMobile = ref(false)
  let mq: MediaQueryList | null = null

  function update(e: MediaQueryListEvent | MediaQueryList) {
    isMobile.value = e.matches
  }

  onMounted(() => {
    mq = window.matchMedia(`(max-width: ${MOBILE_MAX}px)`)
    isMobile.value = mq.matches
    mq.addEventListener('change', update)
  })

  onBeforeUnmount(() => {
    mq?.removeEventListener('change', update)
  })

  return { isMobile: readonly(isMobile) }
}
