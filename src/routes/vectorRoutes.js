const express = require('express');
const {
  vectorStatus,
  triggerPolicyIngestion,
  triggerProductEmbedding,
  searchVectors,
  discountInsight,
} = require('../controllers/vectorController');

const router = express.Router();

router.get('/vectors/status', vectorStatus);
router.post('/vectors/ingest-policies', triggerPolicyIngestion);
router.post('/vectors/embed-products', triggerProductEmbedding);
router.post('/vectors/search', searchVectors);
router.post('/copilot/discount-insight', discountInsight);

module.exports = router;
