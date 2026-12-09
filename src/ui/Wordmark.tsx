// Riječ „Ductura” s istaknutim zadnjim slovom. Završno „a” je zasebni element samo zbog boje; da čitač zaslona i
// alati koji čitaju pristupačno stablo ne razdvoje riječ („Ductur a”), cijeli naziv je u `aria-label`, a slovo je skriveno od stabla.
import type { ElementType } from 'react';

export function Wordmark({ as: Tag = 'p' }: { as?: ElementType }) {
  return (
    <Tag className="brand" aria-label="Ductura">
      Ductur<span aria-hidden="true">a</span>
    </Tag>
  );
}
