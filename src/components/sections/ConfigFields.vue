<script setup lang="ts">
import { ref } from 'vue'
import { useSceneStore, serializeConfig, applyConfig, isSceneModified } from '../../stores/scene'

const store = useSceneStore()

const fileInput = ref<HTMLInputElement | null>(null)
const configMessage = ref<{ kind: 'ok' | 'err'; text: string } | null>(null)

// Confirmation dialog when "New scene" is clicked on a modified scene.
const showResetDialog = ref(false)

function flashMessage(kind: 'ok' | 'err', text: string) {
  configMessage.value = { kind, text }
  setTimeout(() => {
    if (configMessage.value?.text === text) configMessage.value = null
  }, 4000)
}

function saveConfigToFile() {
  try {
    const snapshot = serializeConfig(store)
    const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
    const a = document.createElement('a')
    a.href = url
    a.download = `solix-config-${stamp}.json`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
    flashMessage('ok', 'Saved.')
    return true
  } catch (err: any) {
    flashMessage('err', `Save failed: ${err?.message ?? err}`)
    return false
  }
}

function triggerLoadConfig() {
  fileInput.value?.click()
}

function onConfigFileSelected(ev: Event) {
  const target = ev.target as HTMLInputElement
  const file = target.files?.[0]
  if (!file) return
  const reader = new FileReader()
  reader.onload = () => {
    try {
      const data = JSON.parse(String(reader.result))
      applyConfig(store, data)
      flashMessage('ok', `Loaded ${file.name}.`)
    } catch (err: any) {
      flashMessage('err', `Load failed: ${err?.message ?? err}`)
    } finally {
      target.value = ''
    }
  }
  reader.onerror = () => flashMessage('err', 'Could not read file.')
  reader.readAsText(file)
}

// "New scene" — wipes geometry back to defaults. If the scene differs from
// defaults, ask first whether to save the current scene to a file.
function onNewScene() {
  if (isSceneModified(store)) {
    showResetDialog.value = true
  } else {
    store.resetScene()
    flashMessage('ok', 'New scene.')
  }
}

function dialogSaveAndReset() {
  // Only proceed with the reset if the save actually succeeded — otherwise
  // the user might lose work to a download failure they didn't notice.
  if (saveConfigToFile()) {
    store.resetScene()
    showResetDialog.value = false
  }
}

function dialogDiscardAndReset() {
  store.resetScene()
  showResetDialog.value = false
  flashMessage('ok', 'New scene.')
}

function dialogCancel() {
  showResetDialog.value = false
}
</script>

<template>
  <button class="action-btn full" @click="onNewScene">New scene</button>
  <p class="hint">
    Export the current scene (location, buildings, neighbours, panels,
    graphics) to a JSON file you can keep alongside other notes, or load
    a previously-saved file to restore that scene.
  </p>
  <button class="action-btn full" @click="saveConfigToFile">Save to file…</button>
  <button class="action-btn full" @click="triggerLoadConfig" style="margin-top: 6px;">Load from file…</button>
  <input
    ref="fileInput"
    type="file"
    accept="application/json,.json"
    style="display: none;"
    @change="onConfigFileSelected"
  />
  <p v-if="configMessage" class="hint" :class="{ err: configMessage.kind === 'err' }">
    {{ configMessage.text }}
  </p>

  <!-- Reset confirmation modal: shown only when the scene differs from
       defaults. Three explicit choices instead of a yes/no so users
       don't accidentally discard work. -->
  <teleport to="body">
    <div v-if="showResetDialog" class="cfg-modal-backdrop" @click.self="dialogCancel">
      <div class="cfg-modal" role="dialog" aria-labelledby="reset-dialog-title">
        <h2 id="reset-dialog-title" class="cfg-modal-title">Start a new scene?</h2>
        <p class="cfg-modal-body">
          The current scene has unsaved changes. Save it to a file before
          resetting, or discard your changes and start fresh?
        </p>
        <div class="cfg-modal-actions">
          <button class="action-btn" @click="dialogCancel">Cancel</button>
          <button class="action-btn danger" @click="dialogDiscardAndReset">Discard &amp; start new</button>
          <button class="action-btn primary" @click="dialogSaveAndReset">Save &amp; start new</button>
        </div>
      </div>
    </div>
  </teleport>
</template>
