import React from 'react'
import ReactDOM from 'react-dom/client'
import 'maplibre-gl/dist/maplibre-gl.css'
import './index.css'
import App from './App.jsx'
import { polyfill } from 'mobile-drag-drop'
import { scrollBehaviourDragImageTranslateOverride } from 'mobile-drag-drop/scroll-behaviour'
import 'mobile-drag-drop/default.css'
import { isNativeApp } from './apiBase.js'

// The Android WebView does not turn touch gestures into HTML5 drag events.
if (isNativeApp) {
  polyfill({
    forceApply: true,
    holdToDrag: 250,
    dragImageTranslateOverride: scrollBehaviourDragImageTranslateOverride,
  })
  // Lets the polyfill call preventDefault on touchmove while dragging.
  window.addEventListener('touchmove', () => {}, { passive: false })
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
