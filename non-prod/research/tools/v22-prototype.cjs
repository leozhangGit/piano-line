// Offline adapter for the shared V2.2 detector.
const {V22Detector}=require('../piano-v2');
const bass=require('../models/v22-bass.json');
class V22Prototype extends V22Detector{
  constructor(model,threshold,reference){
    super({...model,bass:model.bass||bass},threshold,reference);
  }
}
module.exports={V22Prototype};
