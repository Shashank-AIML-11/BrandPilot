-- Remove "CTA"/[HOOK]/[BODY] labels from stored content cards.
update public.content_items
set video_script = btrim(regexp_replace(regexp_replace(video_script, '[ \t]*\[(HOOK|BODY|CTA)\][ \t]*', E'\n', 'gi'), E'\n{2,}', E'\n', 'g'), E' \n')
where video_script ~* '\[(HOOK|BODY|CTA)\]';

update public.content_items
set summary = regexp_replace(summary, '\mCTA\M', 'closing message', 'g')
where summary ~ '\mCTA\M';

update public.content_items
set caption = btrim(regexp_replace(caption, '(^|\n)[ \t]*(\*\*|__)?\[?(CTA|Call to action)\]?(\*\*|__)?[ \t]*[:\-–—][ \t]*(\*\*|__)?', '\1', 'gi'), E' \n'),
    body = btrim(regexp_replace(body, '(^|\n)[ \t]*(\*\*|__)?\[?(CTA|Call to action)\]?(\*\*|__)?[ \t]*[:\-–—][ \t]*(\*\*|__)?', '\1', 'gi'), E' \n')
where caption ~* '(^|\n)[ \t]*(\*\*|__)?\[?(CTA|Call to action)\]?(\*\*|__)?[ \t]*[:\-–—]'
   or body ~* '(^|\n)[ \t]*(\*\*|__)?\[?(CTA|Call to action)\]?(\*\*|__)?[ \t]*[:\-–—]';

update public.content_items
set video_script = btrim(regexp_replace(video_script, '(^|\n)[ \t]*(\*\*|__)?(CTA|Call to action)(\*\*|__)?[ \t]*[:\-–—][ \t]*(\*\*|__)?', '\1', 'gi'), E' \n')
where video_script ~* '(^|\n)[ \t]*(\*\*|__)?(CTA|Call to action)(\*\*|__)?[ \t]*[:\-–—]';
