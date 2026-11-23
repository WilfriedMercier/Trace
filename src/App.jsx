import { useId, useState } from 'react'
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

function ElevationControl({ value, onChange }) {
  const inputId = useId()

  return (
    <div className="elevation-control">
      <label className="elevation-icon" htmlFor={inputId} title="Exagération du relief">
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          width="22"
          height="22"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="m3 19 6-12 4 8 3-5 5 9H3Z" />
          <path d="M7 15h2m4 0h2" />
        </svg>
      </label>
      <div className="elevation-panel">
        <label className="elevation-label" htmlFor={inputId}>
          <span>Relief</span>
          <output>{value.toFixed(1)}×</output>
        </label>
        <input
          id={inputId}
          type="range"
          min="0.5"
          max="10"
          step="0.1"
          value={value}
          aria-label="Facteur d'exagération du relief"
          onChange={(event) => onChange(Number(event.target.value))}
        />
      </div>
    </div>
  )
}

export default function App() {
  const [selected, setSelected] = useState('plan')
  const [is3dEnabled, setIs3dEnabled] = useState(false)
  const [elevationFactor, setElevationFactor] = useState(1)

  const handleTerrainToggle = (enabled) => {
    if (enabled) setElevationFactor(1)
    setIs3dEnabled(enabled)
  }

  return (
    <div className="app">
      <header className="header">Cartes gouv</header>
      <div className="map-wrapper">
        <Map
          selected={selected}
          is3dEnabled={is3dEnabled}
          elevationFactor={elevationFactor}
        />
        <LayerSwitcher current={selected} onSelect={setSelected} />
        <TerrainToggle
          is3dEnabled={is3dEnabled}
          onToggle={handleTerrainToggle}
        />
        {is3dEnabled && (
          <ElevationControl
            value={elevationFactor}
            onChange={setElevationFactor}
          />
        )}
      </div>
    </div>
  )
}
