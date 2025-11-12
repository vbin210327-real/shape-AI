const { BASE_URL, API_TOKEN } = require('../../utils/config.js')

Page({
  data: {
    imagePath: '',
    loading: false,
    error: '',
    result: null,
  },

  explainDomainError() {
    return '当前环境拦截了网络请求：\n- 开发者工具：请在“详情-本地设置”勾选“不校验合法域名、web-view、TLS、HTTPS证书”，并重新编译。\n- 真机：必须使用公网 HTTPS 域名，并在小程序后台“服务器域名”分别配置到 request 和 uploadFile。'
  },

  chooseFromAlbum() {
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sourceType: ['album'],
      success: (res) => {
        if (res.tempFiles && res.tempFiles.length > 0) {
          this.setData({ imagePath: res.tempFiles[0].tempFilePath, result: null, error: '' })
        }
      },
      fail: () => this.setData({ error: '选择图片失败，请重试' })
    })
  },

  takePhoto() {
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sourceType: ['camera'],
      success: (res) => {
        if (res.tempFiles && res.tempFiles.length > 0) {
          this.setData({ imagePath: res.tempFiles[0].tempFilePath, result: null, error: '' })
        }
      },
      fail: () => this.setData({ error: '拍照失败或权限未授权' })
    })
  },

  analyze() {
    const { imagePath } = this.data
    if (!imagePath) return
    this.setData({ loading: true, error: '', result: null })

    // First try uploadFile (faster, less memory), then fallback to base64 JSON
    wx.uploadFile({
      url: `${BASE_URL}/analyze`,
      filePath: imagePath,
      name: 'image',
      header: { 'X-Api-Token': API_TOKEN },
      formData: {},
      success: (res) => {
        if (res.statusCode !== 200) {
          console.warn('uploadFile non-200, will fallback', res.statusCode)
          this.fallbackAnalyzeBase64(imagePath)
          return
        }
        try {
          const data = JSON.parse(res.data)
          if (!data.ok) {
            throw new Error(data.detail?.message || '分析失败')
          }
          this.setData({ result: data.data })
        } catch (e) {
          console.error('uploadFile parse error, fallback to base64', e)
          this.fallbackAnalyzeBase64(imagePath)
        }
      },
      fail: (e) => {
        console.error('uploadFile failed, fallback to base64', e)
          if (e) {
            const msg = e.errMsg || ''
            if (/url not in domain list/i.test(msg)) {
              this.setData({ error: this.explainDomainError() })
            } else if (/ECONNREFUSED|ERR_CONNECTION_REFUSED/i.test(msg)) {
              this.setData({ error: `无法连接后端：${BASE_URL}\n请确认：\n1) 在终端执行 cd server && npm i && npm start\n2) 终端日志显示 Physique AI server running\n3) 端口号与 utils/config.js 的 BASE_URL 一致\n4) 在浏览器/终端访问 ${BASE_URL}/health 返回 {"ok":true}` })
            }
          }
          this.fallbackAnalyzeBase64(imagePath)
      },
      complete: () => this.setData({ loading: false })
    })
  },

  fallbackAnalyzeBase64(filePath) {
    // Show loading again for fallback
    this.setData({ loading: true })
    try {
      const fs = wx.getFileSystemManager()
      fs.readFile({
        filePath,
        encoding: 'base64',
        success: (r) => {
          wx.request({
            url: `${BASE_URL}/analyze_base64`,
            method: 'POST',
            header: { 'Content-Type': 'application/json', 'X-Api-Token': API_TOKEN },
            data: { image_base64: r.data, mime: 'image/jpeg' },
            success: (res) => {
              if (res.statusCode !== 200) {
                const msg = (res.data && (res.data.message || res.data.detail?.message || res.data.error)) || `HTTP ${res.statusCode}`
                this.setData({ error: `服务器错误：${msg}` })
                return
              }
              const data = res.data
              if (!data || !data.ok) {
                const msg = data?.message || data?.detail?.message || '分析失败'
                this.setData({ error: msg })
                return
              }
              this.setData({ result: data.data, error: '' })
            },
            fail: (e) => {
              console.error('base64 request failed', e)
              let msg = e?.errMsg || '网络或服务器错误'
              if (e && /url not in domain list/i.test(e.errMsg || '')) {
                msg = this.explainDomainError()
              } else if (e && /ECONNREFUSED|ERR_CONNECTION_REFUSED/i.test(e.errMsg || '')) {
                msg = `无法连接后端：${BASE_URL}\n请确认：\n1) 在终端执行 cd server && npm i && npm start\n2) 终端日志显示 Physique AI server running\n3) 端口号与 utils/config.js 的 BASE_URL 一致\n4) 在浏览器/终端访问 ${BASE_URL}/health 返回 {"ok":true}`
              }
              this.setData({ error: msg })
            },
            complete: () => this.setData({ loading: false })
          })
        },
        fail: (e) => {
          console.error('readFile base64 failed', e)
          this.setData({ error: '读取图片失败，请重试', loading: false })
        }
      })
    } catch (err) {
      console.error('fallbackAnalyzeBase64 error', err)
      this.setData({ error: '兼容方案执行失败', loading: false })
    }
  }
})
