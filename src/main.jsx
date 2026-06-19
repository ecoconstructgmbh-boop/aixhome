import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.jsx'
import './styles.css'
import './mobile-room.css'

const hubUrl = (import.meta.env.VITE_AIX_HUB_URL || 'http://192.168.212.79:3001').replace(/\/$/, '')

class AppErrorBoundary extends React.Component {
  constructor(props) {
    super(props)
    this.state = { error: null }
  }

  static getDerivedStateFromError(error) {
    return { error }
  }

  render() {
    if (this.state.error) {
      return <StartupError error={this.state.error} />
    }
    return this.props.children
  }
}

function StartupError({ error }) {
  return (
    <main className="startup-error">
      <h1>Anwendung konnte nicht gestartet werden</h1>
      <p>{error?.message || 'Unbekannter Fehler'}</p>
      <button type="button" onClick={() => window.location.reload()}>Neu laden</button>
    </main>
  )
}

const root = ReactDOM.createRoot(document.getElementById('root'))

function PcSmartHome() {
  const [devices, setDevices] = React.useState([])
  const [status, setStatus] = React.useState('Loading devices')
  const [busyId, setBusyId] = React.useState('')

  const loadDevices = React.useCallback(async () => {
    try {
      const response = await fetch(`${hubUrl}/api/shelly/devices`)
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Hub API error')
      const switchDevices = (data.devices || []).filter((device) => device.raw?.[`switch:${device.channelId || 0}`] || device.raw?.['switch:0'])
      setDevices(switchDevices)
      const onlineCount = switchDevices.filter((device) => device.online).length
      setStatus(onlineCount ? `${onlineCount} devices online` : 'No online devices')
    } catch (error) {
      setStatus(error.message || 'Hub is not reachable')
    }
  }, [])

  React.useEffect(() => {
    loadDevices()
    const timer = window.setInterval(loadDevices, 5000)
    return () => window.clearInterval(timer)
  }, [loadDevices])

  async function toggleDevice(device) {
    if (!device?.id || busyId) return
    const nextEnabled = !device.enabled
    setBusyId(device.id)
    setDevices((current) => current.map((item) => (
      item.id === device.id ? { ...item, enabled: nextEnabled, watts: nextEnabled ? Math.max(1, Number(item.watts || 1)) : 0 } : item
    )))
    try {
      const response = await fetch(`${hubUrl}/api/shelly/devices/${encodeURIComponent(device.id)}/switch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ on: nextEnabled }),
      })
      const next = await response.json()
      if (!response.ok) throw new Error(next.error || 'Command failed')
      setDevices((current) => current.map((item) => (item.id === device.id ? next : item)))
      setStatus(`${next.name || next.id}: ${next.enabled ? 'On' : 'Off'}`)
    } catch (error) {
      setStatus(error.message || 'Command failed')
      loadDevices()
    } finally {
      setBusyId('')
    }
  }

  return (
    <main style={pcStyles.screen}>
      <section style={pcStyles.header}>
        <div>
          <span style={pcStyles.eyebrow}>AIX Home</span>
          <h1 style={pcStyles.title}>Smart Home</h1>
        </div>
        <a style={pcStyles.link} href="/?full=1">Full view</a>
      </section>

      <section style={pcStyles.panel}>
        <div style={pcStyles.panelHead}>
          <strong>Steckdosen</strong>
          <button style={pcStyles.refresh} type="button" onClick={loadDevices}>Refresh</button>
        </div>
        <p style={pcStyles.status}>{status}</p>
        <div style={pcStyles.grid}>
          {devices.map((device) => (
            <article key={device.id} style={pcStyles.card}>
              <div>
                <strong style={pcStyles.name}>{device.name || device.id}</strong>
                <small style={pcStyles.meta}>{device.ip} - {device.online ? 'online' : 'offline'}</small>
              </div>
              <div style={pcStyles.metrics}>
                <span>{Math.round(Number(device.watts || 0))} W</span>
                <span>{Number(device.temperature || 0).toFixed(1)} C</span>
              </div>
              <button
                style={{
                  ...pcStyles.power,
                  ...(device.enabled ? pcStyles.powerOn : pcStyles.powerOff),
                }}
                type="button"
                disabled={!device.online || busyId === device.id}
                onClick={() => toggleDevice(device)}
              >
                {busyId === device.id ? 'Sending' : device.enabled ? 'Turn off' : 'Turn on'}
              </button>
            </article>
          ))}
        </div>
      </section>
    </main>
  )
}

function PcLoadingScreen() {
  return (
    <main style={pcStyles.screen}>
      <section style={pcStyles.panel}>
        <strong>Loading full Smart Home...</strong>
      </section>
    </main>
  )
}

const pcStyles = {
  screen: {
    minHeight: '100vh',
    background: '#eef2f0',
    color: '#17201b',
    fontFamily: 'Inter, Arial, sans-serif',
    padding: '32px',
  },
  header: {
    alignItems: 'center',
    display: 'flex',
    justifyContent: 'space-between',
    margin: '0 auto 24px',
    maxWidth: '1100px',
  },
  eyebrow: {
    color: '#4b6758',
    fontSize: '13px',
    fontWeight: 700,
    textTransform: 'uppercase',
  },
  title: {
    fontSize: '42px',
    lineHeight: 1,
    margin: '6px 0 0',
  },
  link: {
    color: '#17201b',
    fontWeight: 700,
    textDecoration: 'none',
  },
  panel: {
    background: '#ffffff',
    border: '1px solid #dce4df',
    borderRadius: '8px',
    boxShadow: '0 18px 60px rgba(17, 32, 24, .08)',
    margin: '0 auto',
    maxWidth: '1100px',
    padding: '22px',
  },
  panelHead: {
    alignItems: 'center',
    display: 'flex',
    justifyContent: 'space-between',
  },
  refresh: {
    background: '#17201b',
    border: 0,
    borderRadius: '6px',
    color: '#fff',
    cursor: 'pointer',
    fontWeight: 700,
    padding: '10px 14px',
  },
  status: {
    color: '#5f7067',
    margin: '8px 0 20px',
  },
  grid: {
    display: 'grid',
    gap: '14px',
    gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
  },
  card: {
    background: '#f8faf8',
    border: '1px solid #e3e9e5',
    borderRadius: '8px',
    display: 'grid',
    gap: '14px',
    padding: '16px',
  },
  name: {
    display: 'block',
    fontSize: '18px',
  },
  meta: {
    color: '#687870',
    display: 'block',
    marginTop: '4px',
  },
  metrics: {
    color: '#35473d',
    display: 'flex',
    gap: '12px',
    fontWeight: 700,
  },
  power: {
    border: 0,
    borderRadius: '7px',
    cursor: 'pointer',
    fontSize: '15px',
    fontWeight: 800,
    padding: '12px',
  },
  powerOn: {
    background: '#133d2b',
    color: '#fff',
  },
  powerOff: {
    background: '#e7ece8',
    color: '#17201b',
  },
}

root.render(
  <AppErrorBoundary>
    {new URLSearchParams(window.location.search).get('quick') === '1' ? <PcSmartHome /> : <App />}
  </AppErrorBoundary>,
)
