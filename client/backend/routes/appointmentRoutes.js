const { Router } = require('express');
const { createAppointmentController } = require('../controllers/appointmentController');

function createAppointmentRoutes(io) {
  const router = Router();
  const controller = createAppointmentController(io);

  router.get('/', controller.getAllAppointments);
  router.get('/room/:roomId', controller.getAppointmentByRoom);
  router.post('/', controller.createAppointment);
  router.post('/:id/accept', controller.acceptAppointment);

  return router;
}

module.exports = {
  createAppointmentRoutes,
};
