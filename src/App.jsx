import { useState } from 'react'
import Map from './Map.jsx'
import { baseLayers } from './layers.js'

function LayerSwitcher({ current, onSelect }) {
  return (
    <div className="layer-switcher">
      {Object.entries(baseLayers).map(([key, layer]) => (
        <button
          key={key}
          className={key === current ? 'active' : ''}
          onClick={() => onSelect(key)}
        >
          {layer.name}
        </button>
      ))}
    </div>
  )
}

function TerrainToggle({ is3dEnabled, onToggle }) {
  return (
    <button
      type="button"
      className={`terrain-toggle${is3dEnabled ? ' is-3d' : ''}`}
      aria-label={is3dEnabled ? 'Désactiver la vue 3D' : 'Activer la vue 3D'}
      aria-pressed={is3dEnabled}
      onClick={() => onToggle(!is3dEnabled)}
    >
      <span className={`terrain-toggle-label${!is3dEnabled ? ' active' : ''}`}>
        2D
      </span>
      <span className={`terrain-toggle-label${is3dEnabled ? ' active' : ''}`}>
        3D
      </span>
    </button>
  )
}

export default function App() {
  const [selected, setSelected] = useState('plan')
  const [is3dEnabled, setIs3dEnabled] = useState(false)

  return (
    <div className="app">
      <header className="header">Cartes gouv</header>
      <div className="map-wrapper">
        <Map selected={selected} is3dEnabled={is3dEnabled} />
        <LayerSwitcher current={selected} onSelect={setSelected} />
        <TerrainToggle
          is3dEnabled={is3dEnabled}
          onToggle={setIs3dEnabled}
        />
      </div>
    </div>
  )
}
