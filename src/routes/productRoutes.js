const express = require('express');
const {
  getAllProducts,
  getProductById,
  getProductDiscountHistory,
  createProduct,
  bulkUploadProducts,
  seedProductsCatalog,
} = require('../controllers/productController');

const router = express.Router();

router.post('/seed', seedProductsCatalog);
router.post('/bulk', bulkUploadProducts);
router.post('/', createProduct);
router.get('/', getAllProducts);
router.get('/:id/discount-history', getProductDiscountHistory);
router.get('/:id', getProductById);

module.exports = router;

