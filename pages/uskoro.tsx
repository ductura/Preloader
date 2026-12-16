// „Uskoro!” (ULAZ-USKORO): jedina stranica ductura.org do daljnjega; `next.config.ts` na nju prepisuje svaku adresu.
// Statičan HTML bez JavaScripta, samo znak i naslov: bez gumba, poveznica, prijave i drugog teksta.
import Head from 'next/head';
import type { GetStaticProps } from 'next';
import { uskoroText } from '../src/text.ts';
import { DucturaMark } from '../src/uskoro/mark.tsx';
import { USKORO_CSS } from '../src/uskoro/style.ts';

// `runtime` je tu samo zato da provjera tipova Nexta prihvati objekt; `unstable_runtimeJS` nije u njegovim tipovima.
export const config = { unstable_runtimeJS: false, runtime: 'nodejs' };

type Props = { css: string };

export const getStaticProps: GetStaticProps<Props> = async () => {
  const { inlineStyle } = await import('../scripts/page-assets.ts');
  return { props: { css: inlineStyle(process.cwd(), USKORO_CSS) } };
};

export default function Uskoro({ css }: Props) {
  return (
    <>
      <Head>
        <meta key="viewport" name="viewport" content="width=device-width,initial-scale=1" />
        <title>{uskoroText.title}</title>
        <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
        <style dangerouslySetInnerHTML={{ __html: css }} />
      </Head>
      <main className="uskoro">
        <DucturaMark />
        <h1>{uskoroText.heading}</h1>
      </main>
    </>
  );
}
