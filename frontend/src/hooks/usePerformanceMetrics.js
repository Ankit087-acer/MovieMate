import { useState, useEffect } from 'react';
import { getPerformanceMetrics } from '../api/api';

const INITIAL_METRICS = {
  totalRequests: 0,
  avgResponseTime: 0,
  errorRate: 0,
  cacheHits: 0,
  cacheMisses: 0,
  rateLimited: 0,
};

export const usePerformanceMetrics = () => {
  const [metrics, setMetrics] = useState(INITIAL_METRICS);
  const [history, setHistory] = useState([]);
  const [cacheHitRatio, setCacheHitRatio] = useState('0.0');
  const [details, setDetails] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;

    const fetchMetrics = async () => {
      try {
        const data = await getPerformanceMetrics();
        if (!active || !data) return;
        setMetrics(data.metrics || INITIAL_METRICS);
        setHistory(Array.isArray(data.history) ? data.history : []);
        const totalCache = (data.metrics?.cacheHits || 0) + (data.metrics?.cacheMisses || 0);
        const computedRatio = totalCache === 0
          ? '0.0'
          : ((data.metrics.cacheHits / totalCache) * 100).toFixed(1);
        setCacheHitRatio(data.cacheHitRatio ?? computedRatio);
        setDetails(data.details || null);
        setError('');
      } catch (err) {
        if (active) {
          setError(err.message || 'Could not load backend performance metrics.');
        }
      }
    };

    fetchMetrics();
    const interval = setInterval(fetchMetrics, 2000);

    return () => {
      active = false;
      clearInterval(interval);
    };
  }, []);

  return { metrics, history, cacheHitRatio, details, error };
};
