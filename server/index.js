import express from 'express'
import multer from 'multer'
import axios from 'axios'
import cors from 'cors'
import fs from 'fs'
import path from 'path'
import dotenv from 'dotenv'

dotenv.config()

const app = express()
app.use(cors())
app.use(express.json({ limit: '10mb' }))

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024 } })

// Config
const PORT = process.env.PORT ? Number(process.env.PORT) : 8787
const HOST = process.env.HOST || '0.0.0.0'
const ARK_BASE_URL = process.env.ARK_BASE_URL || 'https://ark.cn-beijing.volces.com/api/v3'
const ARK_MODEL = process.env.ARK_MODEL || 'Doubao-Seed-1.6-vision'
const ARK_ENDPOINT_ID = process.env.ARK_ENDPOINT_ID || ''
const ARK_API_KEY = process.env.ARK_API_KEY
const ARK_TIMEOUT_MS = process.env.ARK_TIMEOUT_MS ? Number(process.env.ARK_TIMEOUT_MS) : 60000

const WEIGHTS = {
  body_fat_score: 0.35,
  waist_shoulder_ratio_score: 0.2,
  head_shoulder_ratio_score: 0.1,
  training_marks_score: 0.1,
  muscle_shape_score: 0.15,
  muscle_girth_score: 0.1,
}

function computeWeightedScore(subscores) {
  let total = 0
  let used = 0
  for (const [k, w] of Object.entries(WEIGHTS)) {
    if (typeof subscores[k] === 'number') {
      total += Math.max(0, Math.min(10, subscores[k])) * w
      used += w
    }
  }
  if (used === 0) return null
  return Number((total / used).toFixed(1))
}

function toDataUrl(mime, buf) {
  const base64 = Buffer.from(buf).toString('base64')
  return `data:${mime};base64,${base64}`
}

function buildPrompt(weights) {
  return `You are a professional physique analyst.
Task: Analyze a male physique photo and output structured scores from 0-10 and reasoning in JSON.

Scoring dimensions (higher is better unless noted):
- body_fat_score (0-10): Lower body fat => higher score. Also estimate body_fat_percent as a number.
- training_marks_score (0-10): Visible training lines, separation, vascularity.
- head_shoulder_ratio_score (0-10): Head-to-shoulder proportion; broader shoulders vs head width scores higher.
- waist_shoulder_ratio_score (0-10): Lower waist-to-shoulder ratio => higher score.
- muscle_shape_score (0-10): Shape/definition/symmetry of major groups.
- muscle_girth_score (0-10): Overall muscular circumference without fat.

Extra assessments to always include in 'reasons' and as structured fields:
- chest_shape: describe chest shape/contour (flat/average/full; upper vs lower chest development).
- shoulder_external_rotation: degree of anterior/externally rotated shoulders (none/mild/moderate/severe).
- frame_size: skeletal frame size (small/medium/large) inferred from bone landmarks vs height.
- somatotype: one of ectomorph(外胚)/mesomorph(中胚)/endomorph(内胚) or mixed.
- training_years: rough estimate of years of consistent resistance training.

Rules:
- Consider posture, lighting, clothing; if uncertain, be conservative and mark uncertain true.
- Only evaluate physique; avoid comments on face/identity.
- Use Chinese for 'reasons'.
- Return pure JSON only, no extra text.
- Ensure the 'reasons' list explicitly contains bullet points for 体脂估计、胸型、肩膀外翻程度、骨架/体型、训练年限 等要点。

Weights for final_score (summing to 1, can renormalize if missing): ${JSON.stringify(weights)}

Output JSON schema strictly:
{
  "body_fat_percent": number,
  "subscores": {
    "body_fat_score": number,
    "training_marks_score": number,
    "head_shoulder_ratio_score": number,
    "waist_shoulder_ratio_score": number,
    "muscle_shape_score": number,
    "muscle_girth_score": number
  },
  "extras": {
    "chest_shape": string, // e.g. "上胸饱满/均衡/偏平"
    "shoulder_external_rotation": string, // "无/轻度/中度/重度/不确定"
    "frame_size": string, // "小/中/大/不确定"
    "somatotype": string, // "外胚/中胚/内胚/混合/不确定"
    "training_years": number // rough estimate, can be 0-15
  },
  "final_score": number, // 1-10 with 0.1 precision
  "reasons": string[],
  "uncertain": boolean
}`
}

async function callDoubaoVision({ dataUrl }) {
  if (!ARK_API_KEY) {
    throw new Error('Missing ARK_API_KEY env var')
  }

  const systemPrompt = 'You are precise, fair, and consistent. Always return valid JSON only.'
  const userText = buildPrompt(WEIGHTS)

  const base = ARK_BASE_URL.replace(/\/$/, '')
  const urlBase = ARK_ENDPOINT_ID
    ? `${base}/endpoints/${encodeURIComponent(ARK_ENDPOINT_ID)}/chat/completions`
    : `${base}/chat/completions`

  const headers = {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${ARK_API_KEY}`,
    'X-API-Key': ARK_API_KEY
  }

  // Variant A: OpenAI-style types
  const payloadA = {
    model: ARK_ENDPOINT_ID || ARK_MODEL,
    messages: [
      { role: 'system', content: systemPrompt },
      {
        role: 'user',
        content: [
          { type: 'text', text: userText },
          { type: 'image_url', image_url: { url: dataUrl } }
        ]
      }
    ],
    temperature: 0.2,
    response_format: { type: 'json_object' }
  }

  // Variant B: Ark-style types (input_text/input_image) and without response_format
  const payloadB = {
    model: ARK_ENDPOINT_ID || ARK_MODEL,
    messages: [
      { role: 'system', content: systemPrompt },
      {
        role: 'user',
        content: [
          { type: 'input_text', text: userText },
          { type: 'input_image', image_url: { url: dataUrl } }
        ]
      }
    ],
    temperature: 0.2
  }

  // Variant C: Ark-style with inline base64 instead of URL
  const base64 = (() => {
    const idx = dataUrl.indexOf(',')
    if (idx !== -1) return dataUrl.slice(idx + 1)
    return ''
  })()
  const payloadC = {
    model: ARK_ENDPOINT_ID || ARK_MODEL,
    messages: [
      { role: 'system', content: systemPrompt },
      {
        role: 'user',
        content: [
          { type: 'input_text', text: userText },
          { type: 'input_image', image_base64: base64, mime_type: 'image/jpeg' }
        ]
      }
    ],
    temperature: 0.2
  }

  async function postOnce(payload) {
    const resp = await axios.post(urlBase, payload, { headers, timeout: ARK_TIMEOUT_MS })
    const choice = resp.data.choices?.[0]
    const content = choice?.message?.content
    if (!content) throw new Error('No content from model')
    let parsed
    try {
      parsed = JSON.parse(content)
    } catch {
      const m = content.match(/\{[\s\S]*\}/)
      if (m) parsed = JSON.parse(m[0])
    }
    if (!parsed) throw new Error('Failed to parse model JSON')
    if (!parsed.final_score && parsed.subscores) {
      const computed = computeWeightedScore(parsed.subscores)
      if (computed != null) parsed.final_score = computed
    }
    if (typeof parsed.final_score === 'number') {
      parsed.final_score = Math.max(1, Math.min(10, Number(parsed.final_score.toFixed(1))))
    }
    // Normalize reasons and make sure body fat shows up as a bullet point
    if (!Array.isArray(parsed.reasons)) parsed.reasons = []
    if (typeof parsed.body_fat_percent === 'number' && !parsed.reasons.some(r => /体脂/.test(String(r)))) {
      const bf = Math.max(0, Math.min(60, Math.round(parsed.body_fat_percent)))
      parsed.reasons.unshift(`体脂估计：${bf}%`)
      parsed.body_fat_percent = bf
    }
    return parsed
  }

  try {
    return await postOnce(payloadA)
  } catch (errA) {
    const status = errA.response?.status
    const msg = errA.response?.data || errA.message
    // Fallback for schema mismatch or unsupported response_format
    if (status && (status === 400 || status === 422)) {
      try {
        return await postOnce(payloadB)
      } catch (errB) {
        const statusB = errB.response?.status
        if (statusB && (statusB === 400 || statusB === 422)) {
          return await postOnce(payloadC)
        }
        throw errB
      }
    }
    throw errA
  }
}

app.get('/health', (_req, res) => {
  res.json({ ok: true })
})

app.post('/analyze', upload.single('image'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'missing_file', message: 'Please upload an image as field "image".' })
    const mime = req.file.mimetype || 'image/jpeg'
    const dataUrl = toDataUrl(mime, req.file.buffer)

    const result = await callDoubaoVision({ dataUrl })
    return res.json({ ok: true, data: result })
  } catch (err) {
    const status = err.response?.status || 500
    const detail = err.response?.data || { message: err.message }
    const message = detail?.error?.message || detail?.msg || detail?.message || err.message || 'Unknown error'
    console.error('Analyze error:', { status, message, ark: detail })
    res.status(status).json({ ok: false, error: 'analysis_failed', message, ark: detail })
  }
})

// Fallback endpoint: accept base64 via JSON body (so client can use wx.request instead of uploadFile)
app.post('/analyze_base64', async (req, res) => {
  try {
    const { dataUrl, image_base64, mime } = req.body || {}
    let finalDataUrl = dataUrl
    if (!finalDataUrl && image_base64) {
      finalDataUrl = `data:${mime || 'image/jpeg'};base64,${image_base64}`
    }
    if (!finalDataUrl) {
      return res.status(400).json({ ok: false, error: 'missing_image', message: 'Provide dataUrl or image_base64 + mime' })
    }
    const result = await callDoubaoVision({ dataUrl: finalDataUrl })
    return res.json({ ok: true, data: result })
  } catch (err) {
    const status = err.response?.status || 500
    const detail = err.response?.data || { message: err.message }
    const message = detail?.error?.message || detail?.msg || detail?.message || err.message || 'Unknown error'
    console.error('Analyze base64 error:', { status, message, ark: detail })
    res.status(status).json({ ok: false, error: 'analysis_failed', message, ark: detail })
  }
})

app.listen(PORT, HOST, () => {
  console.log(`Physique AI server running on http://${HOST}:${PORT}`)
  if (!ARK_API_KEY) {
    console.warn('WARNING: ARK_API_KEY is not set. Calls to Doubao will fail.')
  }
  console.log(`Using model: ${ARK_ENDPOINT_ID || ARK_MODEL} | Ark base: ${ARK_BASE_URL}`)
})
