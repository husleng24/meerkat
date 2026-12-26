export function DataDisclosure(): React.JSX.Element {
  return (
    <div className="mt-2 space-y-1.5 text-[11.5px] leading-relaxed text-ink-2">
      <p>采集会访问选定的来源，检查更新会访问 GitHub。无需登录或模型密钥也能采集、阅读、写判断和回顾。</p>
      <p>
        成稿优先使用 DeepSeek、OpenAI、Anthropic 中首个可用的模型。各家依次读取本机加密密钥、环境变量，
        DeepSeek 还会读取 <code>~/.dsh/.credentials.yaml</code>。删除本机密钥后，其他来源仍可能生效。
      </p>
      <p>
        成稿会将主题、提示词、候选标题、摘要、来源、时间、评分和链接发给模型。
        提问会发送问题、近期对话和相关内容，事件问答也会发送该事件的个人判断。
        解读视频、梳理时间线和核对引用时，模型可能收到字幕、相关报道或引用片段。
      </p>
      <p>
        可选登录通过 Supabase 验证身份，当前不提供同步。启用 Webhook 或邮件后，指定渠道会收到定时简报的主题、日期和摘要。
        手机阅读会通过明文 HTTP 分享单期简报，能连接本机且持有链接的人可在 30 分钟内查看。仅在可信网络使用，可随时停止。
      </p>
    </div>
  )
}
