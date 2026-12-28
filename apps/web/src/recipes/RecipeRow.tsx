import {
  type ProductRecipeSize,
  RECIPE_AMOUNT_MESSAGE,
  type RecipeIngredient,
  recipeItemProblem,
} from '@coffee-shop/shared';
import { useId } from 'react';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { IngredientSizeLink } from './IngredientSizeLink';
import {
  cellOf,
  type DraftCell,
  type DraftRow,
  isMissing,
  isWrong,
  unitWord,
} from './recipe-draft';

function AmountCell({
  item,
  size,
  cell,
  onlySize,
  showError,
  onChange,
}: {
  item: RecipeIngredient;
  size: ProductRecipeSize;
  cell: DraftCell;
  onlySize: boolean;
  showError: boolean;
  onChange: (change: Partial<DraftCell>) => void;
}) {
  const id = useId();
  const unit = unitWord(item.unit);
  const wrong = showError && isWrong(cell);
  const note = wrong
    ? RECIPE_AMOUNT_MESSAGE
    : cell.was && isMissing(cell)
      ? `It was ${`${cell.was.text} ${unitWord(cell.was.unit)}`.trim()}.${unit && ` Enter it in ${unit}.`}`
      : '';

  return (
    <div className="recipe-cell">
      <label className="recipe-cell-size" htmlFor={id}>
        {size.name}
      </label>
      <div className="recipe-cell-controls">
        <input
          id={id}
          className={`ui-control${isMissing(cell) ? ' is-missing' : ''}`}
          inputMode="decimal"
          autoComplete="off"
          enterKeyHint="next"
          aria-label={`${item.name}, ${size.name} (${unit})`}
          placeholder={cell.notUsed ? '' : 'Missing'}
          disabled={cell.notUsed}
          aria-invalid={wrong || undefined}
          aria-describedby={note ? `${id}-note` : undefined}
          value={cell.notUsed ? '' : cell.text}
          onChange={(event) =>
            onChange({ text: event.target.value, unit: item.unit })
          }
        />
        <span aria-hidden="true">{unit}</span>
        {(!onlySize || cell.notUsed) && (
          <label className="recipe-not-used">
            <input
              type="checkbox"
              aria-label={`Not used: ${item.name}, ${size.name}`}
              checked={cell.notUsed}
              onChange={(event) => onChange({ notUsed: event.target.checked })}
            />
            Not used
          </label>
        )}
      </div>
      {note && (
        <p
          className={wrong ? 'ui-field-error' : 'recipe-note'}
          id={`${id}-note`}
        >
          {note}
        </p>
      )}
    </div>
  );
}

export function RecipeRow({
  row,
  item,
  sizes,
  showErrors,
  onChange,
  onRemove,
}: {
  row: DraftRow;
  item: RecipeIngredient;
  sizes: ProductRecipeSize[];
  showErrors: boolean;
  onChange: (sizeId: string, change: Partial<DraftCell>) => void;
  onRemove: () => void;
}) {
  const problem = recipeItemProblem(item);
  return (
    <li className="recipe-row" data-item={item.id}>
      <div className="recipe-row-name">
        <strong>{item.name}</strong>
        {!item.active && <Badge>Inactive</Badge>}
        {problem === 'SIZE_MISSING' && <IngredientSizeLink item={item} />}
        {problem === 'PACKAGING' && (
          <span className="ui-field-error">
            This is a cup or lid now. Remove it.
          </span>
        )}
      </div>
      {sizes.map((size) => (
        <AmountCell
          key={size.id}
          item={item}
          size={size}
          cell={cellOf(row, size.id)}
          onlySize={sizes.length === 1}
          showError={showErrors}
          onChange={(change) => onChange(size.id, change)}
        />
      ))}
      <Button
        className="recipe-remove"
        aria-label={`Remove ${item.name}`}
        onClick={onRemove}
      >
        Remove
      </Button>
    </li>
  );
}
