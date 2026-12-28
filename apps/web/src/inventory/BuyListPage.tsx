import { useEffect } from 'react';
import { RestockLoader } from './RestockPage';

/** What staff see under Buy on Restock, for the owner. */
export function BuyListPage() {
  useEffect(() => {
    document.title = 'Buy list · UCM Coffee Studio';
  }, []);

  return (
    <main className="catalog-page">
      <header className="catalog-page-head">
        <div>
          <h1>Buy list</h1>
          <p>What the shop needs, from the last stock count.</p>
        </div>
      </header>
      <div className="restock-page">
        <RestockLoader failed="The Buy list could not be loaded." forOwner />
      </div>
    </main>
  );
}
