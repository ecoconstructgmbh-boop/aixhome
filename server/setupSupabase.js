import dotenv from 'dotenv'
import path from 'path'
import { fileURLToPath } from 'url'
import pg from 'pg'
import { smartHomeSchemaSql } from './supabaseSchema.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const rootDir = path.resolve(__dirname, '..')

dotenv.config({ path: path.join(rootDir, '.env.local') })
dotenv.config({ path: path.join(rootDir, '.env') })

function databaseUrls() {
  const raw = process.env.SUPABASE_DB_URL || ''
  if (!raw) return []
  const urls = []
  const normalizePassword = (value) => {
    const decoded = decodeURIComponent(value || '')
    return decoded.startsWith('[') && decoded.endsWith(']') ? decoded.slice(1, -1) : decoded
  }
  try {
    const parsed = new URL(raw)
    const cleanPassword = normalizePassword(parsed.password)
    if (cleanPassword !== decodeURIComponent(parsed.password || '')) {
      parsed.password = encodeURIComponent(cleanPassword)
      urls.push(parsed.toString())
    } else {
      urls.push(raw)
    }
    const projectRef = parsed.hostname.match(/^db\.(.+)\.supabase\.co$/)?.[1]
    const password = cleanPassword
    if (projectRef && password) {
      ;[
        'eu-west-1',
        'eu-central-1',
        'us-east-1',
        'us-west-1',
        'us-west-2',
        'ap-southeast-1',
        'ap-southeast-2',
      ].forEach((region) => {
        urls.push(`postgresql://postgres.${projectRef}:${encodeURIComponent(password)}@aws-0-${region}.pooler.supabase.com:6543/postgres`)
      })
    }
  } catch {
    const match = raw.match(/^postgresql:\/\/postgres:\[(.+)\]@(.+)$/)
    if (!match) return [raw]
    urls.push(`postgresql://postgres:${encodeURIComponent(match[1])}@${match[2]}`)
  }
  return urls
}

const connectionStrings = databaseUrls()
if (!connectionStrings.length) {
  console.error('SUPABASE_DB_URL is not configured.')
  process.exit(1)
}

try {
  let lastError = null
  for (const connectionString of connectionStrings) {
    const client = new pg.Client({
      connectionString,
      ssl: { rejectUnauthorized: false },
      connectionTimeoutMillis: 10000,
    })
    try {
      await client.connect()
      await client.query(smartHomeSchemaSql)
      console.log('Supabase smart home schema is ready.')
      lastError = null
      break
    } catch (error) {
      lastError = error
      if (error.code && !['ENOTFOUND', 'ENETUNREACH', 'ETIMEDOUT', 'ECONNREFUSED'].includes(error.code)) {
        break
      }
    } finally {
      await client.end().catch(() => null)
    }
  }
  if (lastError) throw lastError
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
