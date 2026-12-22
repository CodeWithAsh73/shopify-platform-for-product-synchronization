-- Existing UUID order has no merchandising meaning. Recover common size order
-- where possible and use a stable label/ID fallback for other legacy values.
ALTER TABLE public.product_variants ADD COLUMN position integer;

WITH size_values AS (
  SELECT v.id, v.organization_id, v.product_id, v.label,
    upper(trim(coalesce(v.option_values[s.ordinality::integer], v.label))) AS size_value
  FROM public.product_variants v
  JOIN public.products p ON p.organization_id=v.organization_id AND p.id=v.product_id
  LEFT JOIN LATERAL (
    SELECT ordinality FROM unnest(p.option_names) WITH ORDINALITY AS n(name, ordinality)
    WHERE lower(trim(name))='size' LIMIT 1
  ) s ON true
), ranked AS (
  SELECT id, row_number() OVER (
    PARTITION BY organization_id, product_id ORDER BY
      CASE size_value WHEN 'XXXS' THEN 1 WHEN 'XXS' THEN 2 WHEN 'XS' THEN 3
        WHEN 'S' THEN 4 WHEN 'M' THEN 5 WHEN 'L' THEN 6 WHEN 'XL' THEN 7
        WHEN 'XXL' THEN 8 WHEN 'XXXL' THEN 9 ELSE 10 END,
      CASE WHEN size_value ~ '^[0-9]{1,8}$' THEN size_value::numeric END NULLS LAST,
      lower(label), id
  ) AS n FROM size_values
)
UPDATE public.product_variants v SET position=ranked.n FROM ranked WHERE ranked.id=v.id;

ALTER TABLE public.product_variants ALTER COLUMN position SET NOT NULL;
ALTER TABLE public.product_variants ADD CONSTRAINT variant_position_positive CHECK (position > 0);
CREATE INDEX variant_display_order ON public.product_variants(organization_id, product_id, position, id);
GRANT UPDATE(position) ON public.product_variants TO relay_api;
