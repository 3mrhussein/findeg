'use client';

import React, { useState, useEffect } from 'react';
import { Sheet, SheetContent } from '@findeg/ui';
import type { Tag, TagInput } from '@findeg/catalog';
import { TagFormPanel } from './TagFormPanel';
import { createTagAction, updateTagAction, getTagProductCountAction } from '@data/tags/actions';
import { useRouter } from '@i18n/navigation';

interface TagDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tag: Tag | null;
}

export function TagDrawer({ open, onOpenChange, tag }: TagDrawerProps) {
  const router = useRouter();
  const [productCount, setProductCount] = useState<number>(0);

  useEffect(() => {
    if (tag?.id) {
      getTagProductCountAction({ id: Number(tag.id) }).then((res) => {
        if (res.ok) setProductCount(res.data.count || 0);
      });
    } else if (productCount !== 0) {
      Promise.resolve().then(() => setProductCount(0));
    }
  }, [tag, productCount]);

  const handleSubmit = async (data: TagInput) => {
    const res = tag
      ? await updateTagAction({ id: Number(tag.id), input: data })
      : await createTagAction(data);

    if (res.ok) {
      onOpenChange(false);
      router.refresh();
      return { success: true };
    }
    return { success: false, error: res.error.code };
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full sm:max-w-135 p-0 border-l dark:border-slate-800">
        <TagFormPanel
          tag={tag}
          productCount={productCount}
          onSubmit={handleSubmit}
          onClose={() => onOpenChange(false)}
        />
      </SheetContent>
    </Sheet>
  );
}
