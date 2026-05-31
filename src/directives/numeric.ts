import type { Directive } from 'vue'

// Allowed characters for numeric inputs: digits, dot, comma, minus.
// Used by `v-numeric` to filter `beforeinput` events so the field only
// accepts characters that can form a numeric literal — but uses
// `type="text"` under the hood, so the on-screen keyboard always
// includes a minus sign (Android's `type="number"` keypad does not).
const ALLOWED = /^[0-9.,\-]+$/

export const vNumeric: Directive<HTMLInputElement> = {
  mounted(el) {
    if (el.tagName !== 'INPUT') return
    el.setAttribute('type', 'text')
    // No `inputmode` — we want the full text keyboard on mobile so the
    // minus key is reachable. The beforeinput filter below restricts
    // what actually lands in the field.
    if (!el.hasAttribute('autocomplete')) el.setAttribute('autocomplete', 'off')
    if (!el.hasAttribute('autocapitalize')) el.setAttribute('autocapitalize', 'off')
    if (!el.hasAttribute('spellcheck')) el.setAttribute('spellcheck', 'false')
    el.addEventListener('beforeinput', (ev) => {
      const e = ev as InputEvent
      // Deletions / navigations have no `data` — let them through.
      if (e.data == null) return
      if (!ALLOWED.test(e.data)) e.preventDefault()
    })
  }
}
