import React from 'react';

/**
 * Web 预览用的外壳：把应用限制在 390×844 的手机框里并居中，深色底。
 * 只在 web 生效，原生端不加载这个文件。
 */
export default function Root({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <head>
        <meta charSet="utf-8" />
        <meta httpEquiv="X-UA-Compatible" content="IE=edge" />
        <meta name="viewport" content="width=device-width, initial-scale=1, shrink-to-fit=no" />
        <title>FShot · 预览</title>
        <style
          dangerouslySetInnerHTML={{
            __html: `
              html, body { height: 100%; margin: 0; background: #050507; }
              body { display: flex !important; align-items: center !important; justify-content: center !important; overflow: hidden; }
              #root {
                width: 390px !important; height: 844px !important; overflow: hidden;
                background: #0C0C0E !important; border-radius: 28px;
                box-shadow: 0 24px 80px rgba(0,0,0,0.8);
              }
              *, *::before, *::after { box-sizing: border-box; }
              #root > * { width: 100% !important; height: 100% !important; }
            `,
          }}
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
