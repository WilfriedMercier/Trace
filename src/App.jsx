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
    <div className="terrain-toggle">
      <button
        className={is3dEnabled ? 'active' : ''}
        onClick={() => onToggle(!is3dEnabled)}
        aria-label={is3dEnabled ? 'Désactiver la vue 3D' : 'Activer la vue 3D'}
      >
        {is3dEnabled ? '3D' : '2D'}
      </button>
    </div>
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
        <TerrainToggle is3dEnabled={is3dEnabled} onToggle={setIs3dEnabled} />
      </div>
    </div>
  )
}
