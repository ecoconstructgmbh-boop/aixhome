import { createClient } from '@supabase/supabase-js'
import WebSocket from 'ws'

let cachedClient = null

export function isSupabaseServerConfigured() {
  return Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SECRET_KEY)
}

export function getSupabaseServer() {
  if (!isSupabaseServerConfigured()) return null
  if (cachedClient) return cachedClient
  cachedClient = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
    realtime: {
      transport: WebSocket,
    },
  })
  return cachedClient
}
