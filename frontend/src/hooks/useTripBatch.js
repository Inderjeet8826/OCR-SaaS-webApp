import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createTripBatchApi,
  getTripJobApi,
  reparseRawTextApi,
  reverifyTripApi,
} from '../services/api.js';
import { validateSelectedFile } from '../utils/fileHelpers.js';

export function useTripBatch() {
  const [entries, setEntries] = useState([]); // [{ id, file, previewUrl, hint }]
  const [language, setLanguage] = useState('eng+hin');
  const [status, setStatus] = useState('idle'); // idle | processing | success | error
  const [job, setJob] = useState(null);
  const [error, setError] = useState(null);
  const [reverifying, setReverifying] = useState(false);
  const [reparsingIndex, setReparsingIndex] = useState(null);
  const [tripApproval, setTripApproval] = useState(null);

  const pollTimerRef = useRef(null);
  const entriesRef = useRef([]);
  entriesRef.current = entries;

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      stopPolling();
      entriesRef.current.forEach((e) => {
        if (e.previewUrl) URL.revokeObjectURL(e.previewUrl);
      });
    };
  }, [stopPolling]);

  const addFiles = useCallback((fileList) => {
    const incoming = Array.from(fileList || []);
    if (incoming.length === 0) return;

    const errors = [];
    const accepted = [];

    for (const file of incoming) {
      const err = validateSelectedFile(file);
      if (err) {
        errors.push(`${file.name}: ${err}`);
      } else {
        accepted.push({
          id: `${file.name}-${file.size}-${Math.random().toString(36).slice(2, 8)}`,
          file,
          previewUrl: URL.createObjectURL(file),
          hint: 'auto',
        });
      }
    }

    if (errors.length > 0) {
      setError(errors[0]);
    } else {
      setError(null);
    }

    if (accepted.length > 0) {
      setEntries((prev) => {
        const combined = [...prev, ...accepted];
        if (combined.length > 10) {
          combined.slice(10).forEach((extra) => URL.revokeObjectURL(extra.previewUrl));
          setError('Maximum 10 documents allowed per trip batch.');
          return combined.slice(0, 10);
        }
        return combined;
      });
    }
  }, []);

  const updateHint = useCallback((id, hint) => {
    setEntries((prev) => prev.map((e) => (e.id === id ? { ...e, hint } : e)));
  }, []);

  const removeEntry = useCallback((id) => {
    setEntries((prev) => {
      const target = prev.find((e) => e.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((e) => e.id !== id);
    });
  }, []);

  const resetBatch = useCallback(() => {
    stopPolling();
    setEntries((prev) => {
      prev.forEach((e) => {
        if (e.previewUrl) URL.revokeObjectURL(e.previewUrl);
      });
      return [];
    });
    setJob(null);
    setStatus('idle');
    setError(null);
    setTripApproval(null);
    setReparsingIndex(null);
  }, [stopPolling]);

  const startBatch = useCallback(async () => {
    if (entries.length === 0) {
      setError('Please upload at least one document for the trip.');
      return;
    }

    stopPolling();
    setError(null);
    setStatus('processing');

    try {
      const files = entries.map((e) => e.file);
      const hints = entries.map((e) => e.hint);
      const createRes = await createTripBatchApi(files, language, hints);
      const initialJob = createRes?.data;
      setJob(initialJob);

      const poll = async () => {
        try {
          const pollRes = await getTripJobApi(initialJob.jobId);
          const latest = pollRes?.data;
          setJob(latest);

          if (latest?.status === 'completed') {
            setStatus('success');
            return;
          }
          if (latest?.status === 'failed') {
            setError(latest.error || 'Trip batch processing failed.');
            setStatus('error');
            return;
          }
          pollTimerRef.current = setTimeout(poll, 1200);
        } catch (pollErr) {
          setError(
            pollErr?.response?.data?.message ||
              'Lost connection while checking trip verification progress.'
          );
          setStatus('error');
        }
      };

      pollTimerRef.current = setTimeout(poll, 900);
    } catch (err) {
      setError(
        err?.response?.data?.message ||
          (err?.code === 'ERR_NETWORK'
            ? 'Cannot reach the DocLens backend server on port 5050.'
            : 'Unable to start trip verification batch.')
      );
      setStatus('error');
    }
  }, [entries, language, stopPolling]);

  const updateItemField = useCallback((docIndex, key, value) => {
    setTripApproval(null);
    setJob((prev) => {
      if (!prev?.items) return prev;
      const nextItems = prev.items.map((item, idx) =>
        idx === docIndex
          ? {
              ...item,
              approval: null,
              structuredData: {
                ...(item.structuredData || {}),
                [key]: value,
              },
            }
          : item
      );
      return { ...prev, items: nextItems };
    });
  }, []);

  const updateItemRawText = useCallback((docIndex, nextText, pageNumber = null) => {
    setTripApproval(null);
    setJob((prev) => {
      if (!prev?.items) return prev;
      const nextItems = prev.items.map((item, idx) => {
        if (idx !== docIndex) return item;
        if (pageNumber === null || !item.pages?.length) {
          return { ...item, rawText: nextText, approval: null };
        }
        const nextPages = item.pages.map((p) =>
          p.pageNumber === pageNumber ? { ...p, text: nextText } : p
        );
        const combined = nextPages
          .map((p) =>
            nextPages.length > 1
              ? `--- Page ${p.pageNumber} (${p.source}) ---\n${p.text || ''}`
              : p.text || ''
          )
          .join('\n\n');
        return { ...item, pages: nextPages, rawText: combined, approval: null };
      });
      return { ...prev, items: nextItems };
    });
  }, []);

  const reparseItemRawText = useCallback(
    async (docIndex) => {
      const target = job?.items?.[docIndex];
      if (!target) return;
      setReparsingIndex(docIndex);
      setTripApproval(null);
      try {
        const reparseRes = await reparseRawTextApi({
          documentType: target.documentType,
          rawText: target.rawText || '',
          pages: target.pages || [],
        });
        const reparsed = reparseRes?.data;
        if (!reparsed) return;

        const updatedItems = job.items.map((item, idx) =>
          idx === docIndex
            ? {
                ...item,
                approval: null,
                structuredData: reparsed.structuredData || item.structuredData,
                fieldMeta: reparsed.fieldMeta || item.fieldMeta,
              }
            : item
        );

        const reverifyRes = await reverifyTripApi(updatedItems);
        const { documents, summary } = reverifyRes?.data || {};
        setJob((prev) =>
          prev
            ? {
                ...prev,
                items: documents || updatedItems,
                summary: summary || prev.summary,
              }
            : prev
        );
      } catch (err) {
        setError(
          err?.response?.data?.message || 'Failed to sync fields from edited raw text.'
        );
      } finally {
        setReparsingIndex(null);
      }
    },
    [job]
  );

  const approveItem = useCallback((docIndex, approvedBy = '') => {
    const reviewer = approvedBy.trim() || 'Operator';
    const approvedAt = new Date().toISOString();
    setJob((prev) => {
      if (!prev?.items) return prev;
      const nextItems = prev.items.map((item, idx) =>
        idx === docIndex
          ? {
              ...item,
              approval: { approved: true, approvedBy: reviewer, approvedAt },
            }
          : item
      );
      return { ...prev, items: nextItems };
    });
  }, []);

  const unapproveItem = useCallback((docIndex) => {
    setTripApproval(null);
    setJob((prev) => {
      if (!prev?.items) return prev;
      const nextItems = prev.items.map((item, idx) =>
        idx === docIndex ? { ...item, approval: null } : item
      );
      return { ...prev, items: nextItems };
    });
  }, []);

  const approveTripFinal = useCallback((approvedBy = '') => {
    const reviewer = approvedBy.trim() || 'Operator';
    const approvedAt = new Date().toISOString();
    setJob((prev) => {
      if (!prev?.items) return prev;
      const nextItems = prev.items.map((item) =>
        item.status === 'failed'
          ? item
          : {
              ...item,
              approval: item.approval?.approved
                ? item.approval
                : { approved: true, approvedBy: reviewer, approvedAt },
            }
      );
      return { ...prev, items: nextItems };
    });
    setTripApproval({ approved: true, approvedBy: reviewer, approvedAt });
  }, []);

  const unapproveTripFinal = useCallback(() => {
    setTripApproval(null);
  }, []);

  const reverifyBatch = useCallback(async () => {
    if (!job?.items?.length) return;
    setReverifying(true);
    try {
      const res = await reverifyTripApi(job.items);
      const { documents, summary } = res?.data || {};
      setJob((prev) =>
        prev
          ? {
              ...prev,
              items: documents || prev.items,
              summary: summary || prev.summary,
            }
          : prev
      );
    } catch (err) {
      setError(err?.response?.data?.message || 'Failed to re-verify trip documents.');
    } finally {
      setReverifying(false);
    }
  }, [job]);

  return {
    entries,
    language,
    setLanguage,
    status,
    job,
    error,
    reverifying,
    reparsingIndex,
    tripApproval,
    addFiles,
    updateHint,
    removeEntry,
    resetBatch,
    startBatch,
    updateItemField,
    updateItemRawText,
    reparseItemRawText,
    approveItem,
    unapproveItem,
    approveTripFinal,
    unapproveTripFinal,
    reverifyBatch,
  };
}
