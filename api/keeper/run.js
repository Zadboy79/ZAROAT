import { handleApi } from '../_routes.mjs'

// Generated bundle of src/server (run `bun run build:api` after changing it). Web-standard handler.
export async function GET(request) {
  return (await handleApi(request)) ?? new Response('Not found', { status: 404 })
}

export async function POST(request) {
  return (await handleApi(request)) ?? new Response('Not found', { status: 404 })
}
