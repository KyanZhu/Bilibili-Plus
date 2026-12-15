import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { Run } from './controls'

export default function ReportView({ text, run }: { text: string; run: Run }) {
  return (
    <article className="report">
      <Markdown
        remarkPlugins={[remarkGfm]}
        skipHtml
        disallowedElements={['img', 'input']}
        components={{
          a: ({ href, children }) => {
            const id = href?.match(/^https:\/\/www\.bilibili\.com\/video\/(BV[A-Za-z0-9]{10})$/)?.[1]
            if (!id) return <span>{children}</span>
            return (
              <button
                className="source-link"
                title="用默认浏览器查看原视频"
                onClick={() => run({ type: 'videoSource', id })}
              >
                {id} ↗
              </button>
            )
          },
        }}
      >
        {text}
      </Markdown>
    </article>
  )
}
