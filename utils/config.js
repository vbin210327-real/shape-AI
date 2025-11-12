// Auto-pick backend by envVersion (develop/trial/release)
// - develop: WeChat DevTools simulator on your computer
// - trial:   Preview/QR on phone
// - release: Published app on phone
// Note: Phone builds REQUIRE HTTPS on 443 and domain whitelisted in 小程序后台“服务器域名”。

function getEnvVersion() {
  try {
    const info = wx.getAccountInfoSync && wx.getAccountInfoSync()
    return (info && info.miniProgram && info.miniProgram.envVersion) || 'develop'
  } catch (_) {
    return 'develop'
  }
}

// Optional local override via storage (for quick testing without rebuild)
function getStoredOverride() {
  try {
    const v = wx.getStorageSync && wx.getStorageSync('BASE_URL')
    if (v && typeof v === 'string') return v
  } catch (_) {}
  return ''
}

const ENV_BASES = {
  develop: 'http://localhost:8788',
  // Replace the following with your real HTTPS domain (port 443) after you deploy the server
  trial: 'https://YOUR_HTTPS_DOMAIN',
  release: 'https://YOUR_HTTPS_DOMAIN'
}

const env = getEnvVersion()
const override = getStoredOverride()
const BASE_URL = override || ENV_BASES[env] || ENV_BASES.develop

// API token: server checks header 'X-Api-Token'. Not a secret; prevents casual abuse.
function getStoredToken() {
  try {
    const v = wx.getStorageSync && wx.getStorageSync('API_TOKEN')
    if (v && typeof v === 'string') return v
  } catch (_) {}
  return ''
}

const ENV_TOKENS = {
  develop: 'dev-local-token',
  trial: 'YOUR_PUBLIC_API_TOKEN',
  release: 'YOUR_PUBLIC_API_TOKEN'
}

const API_TOKEN = getStoredToken() || ENV_TOKENS[env]

module.exports = { BASE_URL, API_TOKEN }
