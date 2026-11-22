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

export default function App() {
  const [selected, setSelected] = useState('plan')

  return (
    <div className="app">
      <header className="header">Cartes gouv</header>
      <div className="map-wrapper" style={{ position: 'relative', flex: 1 }}>
        <Map layer={baseLayers[selected]} />
        <LayerSwitcher current={selected} onSelect={setSelected} />
      </div>
    </div>
  )
}
