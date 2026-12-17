import { useCallback, useEffect, useRef, useState } from 'react';
import {
  checkHealth,
  extractDocumentApi,
  reparseRawTextApi,
} from '../services/api.js';
import { validateSelectedFile } from '../utils/fileHelpers.js';

export const PROCESSING_STEPS = [
  {
    id: 'upload',
    label: 'Uploading document',
    description: 'Validating file type and transferring to local server.',
  },
  {
    id: 'prepare',
    label: 'Preparing document',
    description: 'Checking signatures, orientation, and preprocessing pages.',
  },
  {
    id: 'extract',
    label: 'Extracting text',
    description: 'Running local OCR and reading-order line reconstruction.',
  },
  {
    id: 'organize',
    label: 'Organizing information',
    description: 'Classifying document type and mapping structured fields.',
  },
];

export function useOcr() {
  const [file, setFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState(null);
  const [language, setLanguage] = useState('eng+hin');
  const [status, setStatus] = useState('idle'); // idle | processing | success | error
  const [activeStepIndex, setActiveStepIndex] = useState(0);
  const [result, setResult] = useState(null);
  const [editedData, setEditedData] = useState(null);
  const [editedRawText, setEditedRawText] = useState('');
  const [approval, setApproval] = useState(null);
  const [reparsing, setReparsing] = useState(false);
  const [error, setError] = useState(null);
  const [backendHealthy, setBackendHealthy] = useState(null);
  const [visionFallbackEnabled, setVisionFallbackEnabled] = useState(false);

  const stageTimersRef = useRef([]);

  const clearStageTimers = useCallback(() => {
    stageTimersRef.current.forEach((id) => clearTimeout(id));
    stageTimersRef.current = [];
  }, []);

  useEffect(() => {
    checkHealth()
      .then((res) => {
        setBackendHealthy(res?.data?.status === 'ok');
        setVisionFallbackEnabled(Boolean(res?.data?.visionFallbackEnabled));
      })
      .catch(() => setBackendHealthy(false));
  }, []);

  // Revoke object URL whenever previewUrl changes or component unmounts
  useEffect(() => {
    return () => {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, [previewUrl]);

  useEffect(() => {
    return () => clearStageTimers();
  }, [clearStageTimers]);

  const selectFile = useCallback((candidateFile) => {
    const validationError = validateSelectedFile(candidateFile);
    if (validationError) {
      setError(validationError);
      return false;
    }

    setError(null);
    setResult(null);
    setEditedData(null);
    setEditedRawText('');
    setApproval(null);
    setStatus('idle');
    setFile(candidateFile);
    setPreviewUrl(URL.createObjectURL(candidateFile));
    return true;
  }, []);

  const removeFile = useCallback(() => {
    clearStageTimers();
    setFile(null);
    setPreviewUrl(null);
    setError(null);
    setResult(null);
    setEditedData(null);
    setEditedRawText('');
    setApproval(null);
    setStatus('idle');
    setActiveStepIndex(0);
  }, [clearStageTimers]);

  const processDocument = useCallback(async () => {
    if (!file) {
      setError('Please select a document before extracting text.');
      return;
    }

    clearStageTimers();
    setStatus('processing');
    setActiveStepIndex(0);
    setError(null);

    try {
      let uploadDone = false;
      const response = await extractDocumentApi(file, language, {
        onUploadProgress: (evt) => {
          if (evt.total && evt.loaded >= evt.total && !uploadDone) {
            uploadDone = true;
            setActiveStepIndex(1);
            stageTimersRef.current.push(
              setTimeout(() => setActiveStepIndex((prev) => Math.max(prev, 2)), 450),
              setTimeout(() => setActiveStepIndex((prev) => Math.max(prev, 3)), 2200)
            );
          }
        },
      });

      clearStageTimers();
      setActiveStepIndex(4);

      const data = response?.data;
      setResult(data);
      setEditedData(data?.structuredData ? { ...data.structuredData } : {});
      setEditedRawText(data?.rawText || '');
      setApproval(null);
      setStatus('success');
    } catch (err) {
      clearStageTimers();
      const apiMessage = err?.response?.data?.message;
      const fallbackMessage =
        err?.code === 'ERR_NETWORK'
          ? 'Cannot reach the DocLens backend server. Make sure the backend is running on port 5050.'
          : 'Unable to process the uploaded document.';
      setError(apiMessage || fallbackMessage);
      setStatus('error');
    }
  }, [file, language, clearStageTimers]);

  const updateField = useCallback((key, value) => {
    setEditedData((prev) => ({
      ...(prev || {}),
      [key]: value,
    }));
    setApproval(null);
  }, []);

  const updateRawText = useCallback((nextText, pageNumber = null) => {
    setApproval(null);
    if (pageNumber === null) {
      setEditedRawText(nextText);
      return;
    }
    setResult((prev) => {
      if (!prev?.pages?.length) {
        setEditedRawText(nextText);
        return prev;
      }
      const nextPages = prev.pages.map((p) =>
        p.pageNumber === pageNumber ? { ...p, text: nextText } : p
      );
      const combined = nextPages
        .map((p) =>
          nextPages.length > 1
            ? `--- Page ${p.pageNumber} (${p.source}) ---\n${p.text || ''}`
            : p.text || ''
        )
        .join('\n\n');
      setEditedRawText(combined);
      return { ...prev, pages: nextPages, rawText: combined };
    });
  }, []);

  const reparseFromRawText = useCallback(async () => {
    if (!result) return;
    setReparsing(true);
    try {
      const res = await reparseRawTextApi({
        documentType: result.documentType,
        rawText: editedRawText,
        pages: result.pages || [],
      });
      const reparsed = res?.data;
      if (reparsed) {
        setEditedData(reparsed.structuredData || {});
        setResult((prev) =>
          prev
            ? {
                ...prev,
                rawText: editedRawText,
                fieldMeta: reparsed.fieldMeta || prev.fieldMeta,
              }
            : prev
        );
        setApproval(null);
      }
    } catch (err) {
      setError(
        err?.response?.data?.message || 'Could not re-extract fields from edited text.'
      );
    } finally {
      setReparsing(false);
    }
  }, [result, editedRawText]);

  const approveFinalData = useCallback((approvedBy = '') => {
    setApproval({
      approved: true,
      approvedBy: approvedBy.trim() || 'Operator',
      approvedAt: new Date().toISOString(),
    });
  }, []);

  const unapproveFinalData = useCallback(() => {
    setApproval(null);
  }, []);

  return {
    file,
    previewUrl,
    language,
    setLanguage,
    status,
    activeStepIndex,
    result,
    editedData,
    editedRawText,
    approval,
    reparsing,
    error,
    backendHealthy,
    visionFallbackEnabled,
    selectFile,
    removeFile,
    processDocument,
    updateField,
    updateRawText,
    reparseFromRawText,
    approveFinalData,
    unapproveFinalData,
  };
}
