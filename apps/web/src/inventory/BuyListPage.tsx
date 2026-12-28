import { useEffect } from 'react';
import { PageHeader } from '../ui/PageHeader';
import { RestockLoader } from './RestockPage';

/** What staff see under Buy on Restock, for the owner. */
export function BuyListPage() {
  useEffect(() => {
    document.title = 'Buy list · UCM Coffee Studio';
  }, []);

  return (
    <main className="ui-page">
      <PageHeader
        title="Buy list"
        help="What the shop needs, from the last stock count."
      />
      <div className="restock-page">
        <RestockLoader failed="The Buy list could not be loaded." forOwner />
      </div>
    </main>
  );
}
